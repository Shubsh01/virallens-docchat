import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { query } from "../db/pool.js";
import { requireAuth, userId } from "../lib/auth.js";
import { HttpError, isUuid } from "../lib/http.js";
import { LlmError, llmConfigured } from "../llm/index.js";
import { answerQuestion, type Citation } from "../rag/answer.js";

export const conversationsRouter = Router();
conversationsRouter.use(requireAuth);

async function ownConversation(uid: string, id: string) {
  if (!isUuid(id)) throw new HttpError(404, "Chat not found");
  const { rows } = await query("SELECT id, title FROM conversations WHERE id = $1 AND user_id = $2", [id, uid]);
  if (!rows[0]) throw new HttpError(404, "Chat not found");
  return rows[0] as { id: string; title: string };
}

/** Marks citations whose document version has since been replaced or deleted. */
async function withFreshness(uid: string, messages: any[]) {
  const versionIds = [...new Set(messages.flatMap((m) => m.cited_version_ids ?? []))];
  const current = new Set<string>();
  if (versionIds.length) {
    const { rows } = await query<{ current_version_id: string }>(
      "SELECT current_version_id FROM documents WHERE user_id = $1 AND current_version_id = ANY($2::uuid[])",
      [uid, versionIds],
    );
    rows.forEach((r) => current.add(r.current_version_id));
  }
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    status: m.status,
    createdAt: m.created_at,
    citations: (m.citations as Citation[]).map((c) => ({ ...c, stale: !current.has(c.versionId) })),
  }));
}

conversationsRouter.get("/", async (req, res) => {
  const { rows } = await query(
    "SELECT id, title, updated_at AS \"updatedAt\" FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 100",
    [userId(req)],
  );
  res.json({ conversations: rows });
});

conversationsRouter.post("/", async (req, res) => {
  const { rows } = await query(
    "INSERT INTO conversations (user_id) VALUES ($1) RETURNING id, title, updated_at AS \"updatedAt\"",
    [userId(req)],
  );
  res.status(201).json({ conversation: rows[0] });
});

conversationsRouter.get("/:id", async (req, res) => {
  const uid = userId(req);
  const convo = await ownConversation(uid, String(req.params.id));
  const { rows } = await query(
    "SELECT * FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at",
    [convo.id, uid],
  );
  res.json({ conversation: convo, messages: await withFreshness(uid, rows) });
});

conversationsRouter.delete("/:id", async (req, res) => {
  const uid = userId(req);
  const convo = await ownConversation(uid, String(req.params.id));
  await query("DELETE FROM conversations WHERE id = $1 AND user_id = $2", [convo.id, uid]);
  res.json({ ok: true });
});

const askLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  keyGenerator: (req) => req.userId ?? "anon",
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

const askBody = z.object({
  content: z.string().trim().min(1, "Ask a question").max(2000, "Question is too long"),
  documentIds: z.array(z.string().uuid()).max(50).optional(),
});

conversationsRouter.post("/:id/messages", askLimiter, async (req, res) => {
  const uid = userId(req);
  const convo = await ownConversation(uid, String(req.params.id));
  const { content, documentIds } = askBody.parse(req.body);
  if (!llmConfigured()) throw new HttpError(503, "No AI provider is configured on the server. Set an API key in .env.");

  const { rows: prior } = await query<{ role: "user" | "assistant"; content: string }>(
    `SELECT role, content FROM messages
     WHERE conversation_id = $1 AND user_id = $2 AND (role = 'user' OR status IN ('answered', 'partial'))
     ORDER BY created_at`,
    [convo.id, uid],
  );
  await query("INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', $3)", [convo.id, uid, content]);

  let answer;
  try {
    answer = await answerQuestion(uid, content, prior, documentIds);
  } catch (err) {
    const rateLimited = err instanceof LlmError && err.status === 429;
    console.error("[ask] failed:", (err as Error).message);
    const msg = rateLimited
      ? "The AI provider is rate limiting requests right now. Wait a minute and ask again."
      : "The AI provider failed to answer. Please try again.";
    const { rows } = await query(
      "INSERT INTO messages (conversation_id, user_id, role, content, status) VALUES ($1, $2, 'assistant', $3, 'error') RETURNING *",
      [convo.id, uid, msg],
    );
    return res.status(200).json({ message: (await withFreshness(uid, rows))[0] });
  }

  const { rows } = await query(
    `INSERT INTO messages (conversation_id, user_id, role, content, status, citations, cited_document_ids, cited_version_ids)
     VALUES ($1, $2, 'assistant', $3, $4, $5, $6, $7) RETURNING *`,
    [
      convo.id,
      uid,
      answer.content,
      answer.status,
      JSON.stringify(answer.citations),
      [...new Set(answer.citations.map((c) => c.documentId))],
      [...new Set(answer.citations.map((c) => c.versionId))],
    ],
  );
  const title = convo.title === "New chat" ? content.slice(0, 60) : convo.title;
  await query("UPDATE conversations SET updated_at = now(), title = $3 WHERE id = $1 AND user_id = $2", [convo.id, uid, title]);
  res.json({ message: (await withFreshness(uid, rows))[0], title });
});
