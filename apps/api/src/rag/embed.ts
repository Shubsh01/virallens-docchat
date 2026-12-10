import { pipeline, env, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { config } from "../config.js";

// Embeddings run locally (bge-small, 384 dims): no API key, no rate limits,
// and document text never leaves the server just to be indexed.
const MODEL = "Xenova/bge-small-en-v1.5";
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";
export const EMBEDDING_DIMS = 384;

env.cacheDir = config.modelCacheDir;

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;
function extractor() {
  extractorPromise ??= pipeline("feature-extraction", MODEL, { dtype: "q8" }) as Promise<FeatureExtractionPipeline>;
  return extractorPromise;
}

async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ex = await extractor();
  const out = await ex(texts, { pooling: "cls", normalize: true });
  return out.tolist() as number[][];
}

export async function embedPassages(texts: string[], batchSize = 16, onBatch?: (done: number) => void) {
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    vectors.push(...(await embed(texts.slice(i, i + batchSize))));
    onBatch?.(Math.min(i + batchSize, texts.length));
  }
  return vectors;
}

export async function embedQuery(text: string): Promise<number[]> {
  const [v] = await embed([QUERY_PREFIX + text]);
  return v;
}

export function warmUpEmbeddings() {
  extractor().catch((err) => console.error("[embed] failed to load model", err));
}
