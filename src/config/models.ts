export type ModelJob = "inbox_agent" | "revise" | "safety_review" | "front_desk_chat" | "briefing";

export type ModelsByJob = Partial<Record<ModelJob, string>>;

// BUILD_PLAN §3. `safety_review` is left out until Phase 3 picks a model from a different provider.
export const DEFAULT_MODELS: ModelsByJob = {
  inbox_agent: "x-ai/grok-4.3",
  revise: "x-ai/grok-4.3",
  front_desk_chat: "x-ai/grok-4.3",
  briefing: "x-ai/grok-4.3",
};
