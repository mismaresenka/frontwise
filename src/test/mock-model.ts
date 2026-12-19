import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

// Scripted language models for tests: nothing networked, nothing paid.

type Chunk = Record<string, unknown>;

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
});

/** The end of one model step; `cost` is what OpenRouter would report. */
export const finish = (reason: "stop" | "tool-calls", cost?: number): Chunk => ({
  type: "finish",
  finishReason: { unified: reason, raw: undefined },
  usage: usage(100, 20),
  ...(cost !== undefined && { providerMetadata: { openrouter: { usage: { cost } } } }),
});

export const text = (t: string): Chunk[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: t },
  { type: "text-end", id: "t" },
];

export const call = (toolName: string, input: unknown, id = `call-${toolName}`): Chunk => ({
  type: "tool-call",
  toolCallId: id,
  toolName,
  input: JSON.stringify(input),
});

/** A model that answers each step with the next script (the last one repeats). */
export function scripted(...steps: Chunk[][]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream({ chunks: (steps[Math.min(i++, steps.length - 1)] ?? []) as never }) }),
  });
}

/** A model whose request fails before streaming, like an OpenRouter 5xx. */
export const down = () =>
  new MockLanguageModelV4({
    doStream: async () => {
      throw new Error("upstream down");
    },
  });
