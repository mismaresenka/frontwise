import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { env } from "@/env";

let provider: ReturnType<typeof createOpenRouter> | undefined;

/** An OpenRouter chat model with usage accounting on, so each response reports its own cost. */
export function openRouterModel(modelId: string) {
  if (!env.OPENROUTER_API_KEY) throw new AiNotConfiguredError();
  provider ??= createOpenRouter({ apiKey: env.OPENROUTER_API_KEY, baseURL: env.OPENROUTER_BASE_URL });
  return provider(modelId, { usage: { include: true } });
}

export class AiNotConfiguredError extends Error {
  constructor() {
    super("OPENROUTER_API_KEY is not set: AI calls are unavailable");
  }
}
