import { config } from "../config.js";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface GenerateOptions {
  system: string;
  messages: ChatTurn[];
  json?: boolean;
  maxTokens?: number;
}

export class LlmError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  // Retry rate limits and transient failures with backoff; free tiers hit 429 often.
  let delay = 1500;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok) return res.json();
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= 3) {
      const text = await res.text().catch(() => "");
      throw new LlmError(`LLM request failed (${res.status}): ${text.slice(0, 300)}`, res.status);
    }
    await new Promise((r) => setTimeout(r, delay));
    delay *= 2;
  }
}

async function gemini(o: GenerateOptions): Promise<string> {
  const { geminiModel, geminiFallbackModel } = config.llm;
  try {
    return await geminiCall(geminiModel, o);
  } catch (err) {
    // Free-tier Gemini returns 503 "overloaded" in bursts; one other model usually has capacity.
    const busy = err instanceof LlmError && (err.status === 429 || (err.status ?? 0) >= 500);
    if (!busy || !geminiFallbackModel || geminiFallbackModel === geminiModel) throw err;
    console.warn(`[llm] ${geminiModel} unavailable (${(err as LlmError).status}), trying ${geminiFallbackModel}`);
    return geminiCall(geminiFallbackModel, o);
  }
}

async function geminiCall(model: string, o: GenerateOptions): Promise<string> {
  const { geminiKey } = config.llm;
  if (!geminiKey) throw new LlmError("GEMINI_API_KEY is not set");
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { "x-goog-api-key": geminiKey },
    {
      systemInstruction: { parts: [{ text: o.system }] },
      contents: o.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: o.maxTokens ?? 1500,
        ...(o.json ? { responseMimeType: "application/json" } : {}),
      },
    },
  );
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p: { text?: string }) => p.text ?? "").join("");
}

async function anthropic(o: GenerateOptions): Promise<string> {
  const { anthropicKey, anthropicModel } = config.llm;
  if (!anthropicKey) throw new LlmError("ANTHROPIC_API_KEY is not set");
  const data = await postJson(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": anthropicKey, "anthropic-version": "2023-06-01" },
    {
      model: anthropicModel,
      max_tokens: o.maxTokens ?? 1500,
      temperature: 0.1,
      system: o.system + (o.json ? "\nRespond with a single JSON object and nothing else." : ""),
      messages: o.messages,
    },
  );
  return (data?.content ?? []).map((b: { text?: string }) => b.text ?? "").join("");
}

async function openai(o: GenerateOptions): Promise<string> {
  const { openaiKey, openaiModel } = config.llm;
  if (!openaiKey) throw new LlmError("OPENAI_API_KEY is not set");
  const data = await postJson(
    "https://api.openai.com/v1/chat/completions",
    { authorization: `Bearer ${openaiKey}` },
    {
      model: openaiModel,
      temperature: 0.1,
      max_tokens: o.maxTokens ?? 1500,
      ...(o.json ? { response_format: { type: "json_object" } } : {}),
      messages: [{ role: "system", content: o.system }, ...o.messages],
    },
  );
  return data?.choices?.[0]?.message?.content ?? "";
}

export function generate(o: GenerateOptions): Promise<string> {
  switch (config.llm.provider) {
    case "anthropic":
      return anthropic(o);
    case "openai":
      return openai(o);
    default:
      return gemini(o);
  }
}

export function llmConfigured(): boolean {
  const { provider, geminiKey, anthropicKey, openaiKey } = config.llm;
  return Boolean(provider === "anthropic" ? anthropicKey : provider === "openai" ? openaiKey : geminiKey);
}

/** Parses a JSON object out of a model reply, tolerating code fences. */
export function parseJsonReply<T>(text: string): T | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}
