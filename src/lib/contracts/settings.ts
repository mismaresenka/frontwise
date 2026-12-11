import { z } from "zod";
import { MODEL_JOBS } from "@/config/models";

/** GET /api/internal/settings — n8n reads the pause switch, limits and model per job. */
export const settingsResponse = z.object({
  paused: z.boolean(),
  dailySendLimit: z.int(),
  dailySpendCapUsd: z.number(),
  models: z.partialRecord(z.enum(MODEL_JOBS), z.string()),
  /** Used when the job's primary model errors. */
  fallbackModels: z.partialRecord(z.enum(MODEL_JOBS), z.string()),
  /** Replies sent today (business timezone); W2 checks sendLimitReached again right before sending. */
  sentToday: z.int(),
  sendLimitReached: z.boolean(),
});
export type SettingsResponse = z.infer<typeof settingsResponse>;

/** Model ids look like OpenRouter's: provider/model, e.g. x-ai/grok-4.3. */
export const modelId = z.string().regex(/^[\w.-]+\/[\w.:-]+$/, "Use the provider/model form, e.g. x-ai/grok-4.3");

const requiredNumber = (schema: z.ZodNumber) => z.string().trim().min(1, "Required").pipe(z.coerce.number<string>().pipe(schema));

/** The dashboard Settings form. */
export const settingsForm = z.object({
  assistantPaused: z.boolean(),
  dailySendLimit: requiredNumber(z.number().int("Use a whole number").min(0).max(10_000)),
  dailySpendCapUsd: requiredNumber(z.number().min(0).max(1_000)),
  models: z.partialRecord(z.enum(MODEL_JOBS), modelId),
  fallbackModels: z.partialRecord(z.enum(MODEL_JOBS), modelId),
});
export type SettingsFormValues = z.infer<typeof settingsForm>;

/** Parses the Settings form; errors are keyed by field name (e.g. "model.inbox_agent"). Empty model = unset. */
export function parseSettingsForm(
  formData: FormData,
): { ok: true; data: SettingsFormValues } | { ok: false; errors: Record<string, string> } {
  const text = (key: string) => String(formData.get(key) ?? "").trim();
  const byJob = (prefix: string) =>
    Object.fromEntries(MODEL_JOBS.map((job) => [job, text(`${prefix}.${job}`)]).filter(([, v]) => v));
  const result = settingsForm.safeParse({
    assistantPaused: formData.get("assistantPaused") === "on",
    dailySendLimit: text("dailySendLimit"),
    dailySpendCapUsd: text("dailySpendCapUsd"),
    models: byJob("model"),
    fallbackModels: byJob("fallback"),
  });
  if (result.success) return { ok: true, data: result.data };
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const [field, job] = issue.path;
    const key =
      field === "models" ? `model.${String(job)}` : field === "fallbackModels" ? `fallback.${String(job)}` : String(field);
    errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}
