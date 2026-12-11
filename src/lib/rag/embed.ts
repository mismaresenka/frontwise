import { env } from "@/env";

/** Turns text into vectors. One implementation today (Ollama); kept behind an interface so it can change. */
export type Embedder = {
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
};

export class EmbeddingsError extends Error {}

/**
 * Ollama's POST /api/embed. nomic-embed-text expects a task prefix: "search_document: " for stored
 * chunks and "search_query: " for queries; without them retrieval quality drops noticeably.
 */
export function ollamaEmbedder(
  config = { baseUrl: env.EMBEDDINGS_BASE_URL, model: env.EMBEDDINGS_MODEL, dim: env.EMBEDDINGS_DIM },
): Embedder {
  const embed = async (input: string[]): Promise<number[][]> => {
    let response: Response;
    try {
      response = await fetch(new URL("/api/embed", config.baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: config.model, input }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new EmbeddingsError(`Ollama isn't reachable at ${config.baseUrl}: is it running?`, { cause: err });
    }
    if (!response.ok) throw new EmbeddingsError(`Ollama returned ${response.status}: ${await response.text()}`);
    const { embeddings } = (await response.json()) as { embeddings?: number[][] };
    if (!embeddings || embeddings.length !== input.length || embeddings.some((e) => e.length !== config.dim)) {
      throw new EmbeddingsError(`Ollama returned unexpected embeddings (expected ${input.length} × ${config.dim})`);
    }
    return embeddings;
  };

  return {
    embedDocuments: async (texts) => {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 32) {
        out.push(...(await embed(texts.slice(i, i + 32).map((t) => `search_document: ${t}`))));
      }
      return out;
    },
    embedQuery: async (text) => (await embed([`search_query: ${text}`]))[0]!,
  };
}
