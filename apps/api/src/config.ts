import { randomBytes } from "node:crypto";

function int(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  console.warn("[config] JWT_SECRET not set: using a random one, so sessions reset when the server restarts.");
}

export const config = {
  port: int("PORT", 4000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://docchat:docchat@localhost:5433/docchat",
  // In dev a random secret is fine: sessions just reset on restart.
  jwtSecret: jwtSecret ?? randomBytes(32).toString("hex"),
  cookieSecure: process.env.COOKIE_SECURE === "true",
  maxUploadBytes: int("MAX_UPLOAD_MB", 25) * 1024 * 1024,
  modelCacheDir: process.env.MODEL_CACHE_DIR ?? "../../.model-cache",
  llm: {
    provider: (process.env.LLM_PROVIDER ?? "gemini") as "gemini" | "anthropic" | "openai",
    geminiKey: process.env.GEMINI_API_KEY,
    geminiModel: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL ?? "gemini-flash-latest",
    anthropicKey: process.env.ANTHROPIC_API_KEY,
    anthropicModel: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
    openaiKey: process.env.OPENAI_API_KEY,
    openaiModel: process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
  },
  rag: {
    // Chunks below this cosine similarity are not considered evidence.
    minSimilarity: Number(process.env.RAG_MIN_SIMILARITY ?? 0.5),
    topK: int("RAG_TOP_K", 8),
  },
};
