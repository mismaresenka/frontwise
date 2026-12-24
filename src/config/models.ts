export const MODEL_JOBS = ["inbox_agent", "revise", "safety_review", "front_desk_chat", "briefing"] as const;
export type ModelJob = (typeof MODEL_JOBS)[number];

export type ModelsByJob = Partial<Record<ModelJob, string>>;

// BUILD_PLAN §3. The safety reviewer must come from a different provider than whichever model drafted
// (primary or fallback); check-draft also refuses a same-provider review at runtime (DECISIONS D23).
export const DEFAULT_MODELS: ModelsByJob = {
  inbox_agent: "x-ai/grok-4.3",
  safety_review: "mistralai/mistral-5-flash",
  revise: "x-ai/grok-4.3",
  front_desk_chat: "x-ai/grok-4.3",
  briefing: "x-ai/grok-4.3",
};

// A different provider from the primary (so an xAI outage doesn't stop the assistant) and from the safety
// reviewer (so a fallback draft is still reviewed by another provider). DECISIONS D19, D23, D39.
// The safety review has no fallback: if it can't run, the draft is held.
export const DEFAULT_FALLBACK_MODELS: ModelsByJob = {
  inbox_agent: "anthropic/claude-haiku-5.5",
  revise: "anthropic/claude-haiku-5.5",
  front_desk_chat: "anthropic/claude-haiku-5.5",
  briefing: "anthropic/claude-haiku-5.5",
};

/** Previous defaults, replaced by the seed when the owner never changed them. */
export const RETIRED_DEFAULT_MODELS = ["google/gemini-3.7-flash", "google/gemini-3.1-flash-lite"];

/** "x-ai/grok-4.3" → "x-ai". */
export const providerOf = (modelId: string) => modelId.split("/")[0]!.toLowerCase();

// USD per 1M tokens, checked against OpenRouter's model list on 2026-12-11. Only a fallback:
// the cost OpenRouter reports per request always wins.
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "x-ai/grok-4.3": { input: 1.25, output: 2.5 },
  "x-ai/grok-4.7": { input: 2.0, output: 6.0 },
  "google/gemini-3.7-flash": { input: 0.75, output: 3.75 },
  "google/gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "anthropic/claude-haiku-5.5": { input: 0.1, output: 0.5 },
  "mistralai/mistral-5-flash": { input: 0.084, output: 0.24 }, // checked 2026-12-24
};

/** Reported cost if given; otherwise from the price table; null when unknown (never a misleading 0). */
export function computeCost(input: {
  model?: string | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  reportedCostUsd?: number | null;
}): number | null {
  if (input.reportedCostUsd != null) return input.reportedCostUsd;
  const price = input.model ? MODEL_PRICES[input.model] : undefined;
  if (!price || input.tokensIn == null || input.tokensOut == null) return null;
  return (input.tokensIn * price.input + input.tokensOut * price.output) / 1_000_000;
}
