import type { Embedder } from "@/lib/rag/embed";

/** Deterministic bag-of-words vectors (768 dims): texts sharing words are close. No Ollama needed. */
export function fakeEmbedder(): Embedder & { calls: number } {
  const vec = (text: string) => {
    const v = new Array<number>(768).fill(0);
    for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      let h = 0;
      for (const ch of word) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      v[h % 768]! += 1;
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  };
  const embedder = {
    calls: 0,
    embedDocuments: async (texts: string[]) => (embedder.calls++, texts.map(vec)),
    embedQuery: async (text: string) => (embedder.calls++, vec(text)),
  };
  return embedder;
}
