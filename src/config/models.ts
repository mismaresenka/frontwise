export const MODEL_JOBS = ["inbox_agent", "revise", "safety_review", "front_desk_chat", "briefing"] as const;
export type ModelJob = (typeof MODEL_JOBS)[number];

export type ModelsByJob = Partial<Record<ModelJob, string>>;

// BUILD_PLAN §3. `safety_review` is left out until Phase 3 picks a model from a different provider.
export const DEFAULT_MODELS: ModelsByJob = {
  inbox_agent: "x-ai/grok-4.3",
  revise: "x-ai/grok-4.3",
  front_desk_chat: "x-ai/grok-4.3",
  briefing: "x-ai/grok-4.3",
};

// A different provider from the primary, so an xAI outage doesn't stop the assistant (DECISIONS D19).
export const DEFAULT_FALLBACK_MODELS: ModelsByJob = {
  inbox_agent: "google/gemini-3.7-flash",
  revise: "google/gemini-3.7-flash",
  front_desk_chat: "google/gemini-3.7-flash",
  briefing: "google/gemini-3.7-flash",
};

// USD per 1M tokens, checked against OpenRouter's model list on 2026-12-11. Only a fallback:
// the cost OpenRouter reports per request always wins.
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "x-ai/grok-4.3": { input: 1.25, output: 2.5 },
  "x-ai/grok-4.7": { input: 2.0, output: 6.0 },
  "google/gemini-3.7-flash": { input: 0.75, output: 3.75 },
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
