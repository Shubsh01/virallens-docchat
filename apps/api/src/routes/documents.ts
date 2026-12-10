import { Router } from "express";
import multer from "multer";
import { config } from "../config.js";
import { query, tx } from "../db/pool.js";
import { detectKind } from "../ingest/extract.js";
import { wakeWorker } from "../ingest/worker.js";
import { requireAuth, userId } from "../lib/auth.js";
import { HttpError, isUuid } from "../lib/http.js";

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

export const REDACTED_MESSAGE = "This answer used a document that has since been deleted, so it was removed.";

const LIST_SQL = `
  SELECT d.id, d.name, d.summary, d.suggested_questions, d.created_at, d.updated_at,
         cv.version AS current_version, cv.page_count, cv.ready_at,
         lv.id AS latest_version_id, lv.version AS latest_version, lv.status AS latest_status,
         lv.progress AS latest_progress, lv.error AS latest_error, lv.filename AS latest_filename
  FROM documents d
  LEFT JOIN document_versions cv ON cv.id = d.current_version_id
  LEFT JOIN LATERAL (
    SELECT id, version, status, progress, error, filename FROM document_versions
    WHERE document_id = d.id ORDER BY version DESC LIMIT 1
  ) lv ON true
  WHERE d.user_id = $1`;

function toDto(r: any) {
  return {
    id: r.id,
    name: r.name,
    summary: r.summary,
    suggestedQuestions: r.suggested_questions ?? [],
    currentVersion: r.current_version,
    pageCount: r.page_count,
    readyAt: r.ready_at,
    updatedAt: r.updated_at,
    latest: r.latest_version_id
      ? {
          id: r.latest_version_id,
          version: r.latest_version,
          status: r.latest_status,
          progress: r.latest_progress,
          error: r.latest_error,
          filename: r.latest_filename,
        }
      : null,
  };
}

documentsRouter.get("/", async (req, res) => {
  const { rows } = await query(`${LIST_SQL} ORDER BY d.updated_at DESC`, [userId(req)]);
  res.json({ documents: rows.map(toDto) });
});

documentsRouter.post("/", upload.single("file"), async (req, res) => {
  const uid = userId(req);
  const file = req.file;
  if (!file) throw new HttpError(400, "No file uploaded");
  // multer decodes multipart filenames as latin1
  const filename = Buffer.from(file.originalname, "latin1").toString("utf8").replace(/[\\/]/g, "_").slice(0, 200);
  if (!detectKind(filename, file.mimetype)) throw new HttpError(415, "Unsupported file type. Upload PDF, DOCX, TXT or Markdown.");
  if (file.size === 0) throw new HttpError(400, "The file is empty");
  const replaceId = req.body?.documentId;
  if (replaceId !== undefined && !isUuid(replaceId)) throw new HttpError(400, "Invalid document id");

  const result = await tx(async (client) => {
    let docId: string;
    if (replaceId) {
      const { rows } = await client.query("SELECT id FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE", [replaceId, uid]);
      if (!rows[0]) throw new HttpError(404, "Document not found");
      docId = rows[0].id;
    } else {
      // Same file name means "new version of the same document".
      const { rows } = await client.query(
        `INSERT INTO documents (user_id, name, name_key) VALUES ($1, $2, lower($2))
         ON CONFLICT (user_id, name_key) DO UPDATE SET updated_at = now()
         RETURNING id`,
        [uid, filename],
      );
      docId = rows[0].id;
      await client.query("SELECT 1 FROM documents WHERE id = $1 FOR UPDATE", [docId]);
    }
    const { rows: vrows } = await client.query(
      `INSERT INTO document_versions (document_id, user_id, version, filename, mime, size_bytes, status, raw)
       VALUES ($1, $2, (SELECT coalesce(max(version), 0) + 1 FROM document_versions WHERE document_id = $1), $3, $4, $5, 'queued', $6)
       RETURNING id, version`,
      [docId, uid, filename, file.mimetype, file.size, file.buffer],
    );
    await client.query("UPDATE documents SET updated_at = now() WHERE id = $1", [docId]);
    return { documentId: docId, versionId: vrows[0].id, version: vrows[0].version };
  });

  wakeWorker();
  const { rows } = await query(`${LIST_SQL} AND d.id = $2`, [uid, result.documentId]);
  res.status(201).json({ document: toDto(rows[0]), isNewVersion: result.version > 1 });
});

documentsRouter.get("/:id", async (req, res) => {
  const uid = userId(req);
  if (!isUuid(req.params.id)) throw new HttpError(404, "Document not found");
  const { rows } = await query(`${LIST_SQL} AND d.id = $2`, [uid, req.params.id]);
  if (!rows[0]) throw new HttpError(404, "Document not found");
  const versions = await query(
    `SELECT id, version, filename, size_bytes, page_count, status, error, created_at, ready_at
     FROM document_versions WHERE document_id = $1 AND user_id = $2 ORDER BY version DESC`,
    [req.params.id, uid],
  );
  res.json({ document: toDto(rows[0]), versions: versions.rows });
});

/**
 * Hard delete. Cascades remove every version, page and chunk (with its
 * embedding). Assistant answers that cited the document are redacted too,
 * because they contain text derived from it.
 */
documentsRouter.delete("/:id", async (req, res) => {
  const uid = userId(req);
  if (!isUuid(req.params.id)) throw new HttpError(404, "Document not found");
  const deleted = await tx(async (client) => {
    const r = await client.query("DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING id", [req.params.id, uid]);
    if (!r.rowCount) return false;
    await client.query(
      `UPDATE messages SET content = $3, status = 'redacted', citations = '[]', cited_document_ids = '{}', cited_version_ids = '{}'
       WHERE user_id = $1 AND $2 = ANY(cited_document_ids)`,
      [uid, req.params.id, REDACTED_MESSAGE],
    );
    return true;
  });
  if (!deleted) throw new HttpError(404, "Document not found");
  res.json({ ok: true });
});

/** Source viewer: the cited chunk plus its full page, for checking an answer. */
documentsRouter.get("/chunks/:chunkId", async (req, res) => {
  const uid = userId(req);
  if (!isUuid(req.params.chunkId)) throw new HttpError(404, "Source not found");
  const { rows } = await query(
    `SELECT c.id, c.content, c.page_number, c.section, c.kind, d.id AS document_id, d.name AS document_name,
            v.version, p.content AS page_content, (d.current_version_id = c.version_id) AS is_current
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     JOIN document_versions v ON v.id = c.version_id
     LEFT JOIN pages p ON p.version_id = c.version_id AND p.page_number = c.page_number
     WHERE c.id = $1 AND c.user_id = $2`,
    [req.params.chunkId, uid],
  );
  if (!rows[0]) throw new HttpError(404, "This source no longer exists. The document was deleted or replaced by a newer version.");
  const r = rows[0];
  res.json({
    source: {
      chunkId: r.id,
      documentId: r.document_id,
      documentName: r.document_name,
      version: r.version,
      pageNumber: r.page_number,
      section: r.section,
      kind: r.kind,
      content: r.content,
      pageContent: r.page_content,
      isCurrent: r.is_current,
    },
  });
});
