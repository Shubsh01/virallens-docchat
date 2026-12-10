import pgvector from "pgvector/pg";
import { pool } from "../db/pool.js";
import { embedQuery } from "./embed.js";

export interface RetrievedChunk {
  id: string;
  documentId: string;
  versionId: string;
  documentName: string;
  version: number;
  pageNumber: number;
  kind: "text" | "table";
  section: string | null;
  content: string;
  similarity: number; // cosine similarity, 0..1
  keywordHit: boolean;
  score: number; // fused rank score
}

const STOPWORDS = new Set(
  "a an the is are was were be been of in on at to for from by with and or not no what which who whom whose when where why how does do did can could should would will shall may might this that these those it its i me my we our you your they their there here about into than then as if so".split(" "),
);

/** Builds an OR tsquery from the question's meaningful words. */
export function keywordQuery(question: string): string | null {
  const words = (question.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}\-.]*/gu) ?? [])
    .map((w) => w.replace(/[.\-]+$/g, ""))
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  const unique = [...new Set(words)].slice(0, 20);
  return unique.length ? unique.join(" | ") : null;
}

/**
 * Hybrid retrieval scoped to one user's *current* document versions.
 * Vector search finds paraphrases; full-text search finds exact terms such as
 * SKUs, names and numbers in tables that embeddings blur. Results are fused
 * with reciprocal rank fusion.
 */
export async function retrieve(
  userId: string,
  question: string,
  opts: { documentIds?: string[]; limit?: number } = {},
): Promise<RetrievedChunk[]> {
  const limit = opts.limit ?? 8;
  const qvec = await embedQuery(question);
  const docFilter = opts.documentIds?.length ? opts.documentIds : null;
  const tsq = keywordQuery(question);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Per-user filtering happens after the HNSW scan; iterative scan keeps
    // fetching until enough rows survive the filter.
    await client.query("SET LOCAL hnsw.iterative_scan = relaxed_order").catch(() => {});
    const base = `
      FROM chunks c
      JOIN documents d ON d.id = c.document_id AND d.current_version_id = c.version_id
      JOIN document_versions v ON v.id = c.version_id
      WHERE c.user_id = $1 AND d.user_id = $1 AND v.status = 'ready'
        AND ($3::uuid[] IS NULL OR c.document_id = ANY($3))`;
    const cols = `c.id, c.document_id, c.version_id, d.name AS document_name, v.version, c.page_number, c.kind, c.section, c.content`;

    const vec = await client.query(
      `SELECT ${cols}, 1 - (c.embedding <=> $2) AS similarity ${base}
       ORDER BY c.embedding <=> $2 LIMIT 30`,
      [userId, pgvector.toSql(qvec), docFilter],
    );
    const kw = tsq
      ? await client.query(
          `SELECT ${cols}, 1 - (c.embedding <=> $2) AS similarity, ts_rank_cd(c.tsv, to_tsquery('english', $4)) AS rank ${base}
             AND c.tsv @@ to_tsquery('english', $4)
           ORDER BY rank DESC LIMIT 30`,
          [userId, pgvector.toSql(qvec), docFilter, tsq],
        ).catch(() => ({ rows: [] as any[] }))
      : { rows: [] as any[] };
    await client.query("COMMIT");

    const byId = new Map<string, RetrievedChunk>();
    const add = (row: any, rank: number, fromKeyword: boolean) => {
      const existing = byId.get(row.id);
      const rrf = 1 / (60 + rank);
      if (existing) {
        existing.score += rrf;
        existing.keywordHit ||= fromKeyword;
        return;
      }
      byId.set(row.id, {
        id: row.id,
        documentId: row.document_id,
        versionId: row.version_id,
        documentName: row.document_name,
        version: row.version,
        pageNumber: row.page_number,
        kind: row.kind,
        section: row.section,
        content: row.content,
        similarity: Number(row.similarity),
        keywordHit: fromKeyword,
        score: rrf,
      });
    };
    vec.rows.forEach((r, i) => add(r, i, false));
    kw.rows.forEach((r, i) => add(r, i, true));
    return [...byId.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
