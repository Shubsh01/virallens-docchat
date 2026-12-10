import cookieParser from "cookie-parser";
import express from "express";
import { config } from "./config.js";
import { migrate } from "./db/migrate.js";
import { startWorker } from "./ingest/worker.js";
import { errorHandler } from "./lib/http.js";
import { llmConfigured } from "./llm/index.js";
import { warmUpEmbeddings } from "./rag/embed.js";
import { authRouter } from "./routes/auth.js";
import { conversationsRouter } from "./routes/conversations.js";
import { documentsRouter } from "./routes/documents.js";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.get("/api/health", (_req, res) => res.json({ ok: true, llm: llmConfigured() ? config.llm.provider : null }));
app.use("/api/auth", authRouter);
app.use("/api/documents", documentsRouter);
app.use("/api/conversations", conversationsRouter);
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
app.use(errorHandler);

async function main() {
  await migrate();
  await startWorker();
  warmUpEmbeddings();
  app.listen(config.port, () => {
    console.log(`[api] listening on :${config.port} (LLM: ${llmConfigured() ? config.llm.provider : "not configured"})`);
  });
}

main().catch((err) => {
  console.error("[api] failed to start:", err);
  process.exit(1);
});
