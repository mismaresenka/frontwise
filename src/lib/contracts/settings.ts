import { z } from "zod";
import { MODEL_JOBS } from "@/config/models";

/** GET /api/internal/settings — n8n reads the pause switch, limits and model per job. */
export const settingsResponse = z.object({
  paused: z.boolean(),
  dailySendLimit: z.int(),
  dailySpendCapUsd: z.number(),
  models: z.partialRecord(z.enum(MODEL_JOBS), z.string()),
});
export type SettingsResponse = z.infer<typeof settingsResponse>;

/** Model ids look like OpenRouter's: provider/model, e.g. x-ai/grok-4.3. */
export const modelId = z.string().regex(/^[\w.-]+\/[\w.:-]+$/, "Use the provider/model form, e.g. x-ai/grok-4.3");
