import { z } from "zod";

/** POST /api/internal/notify — send the owner a Telegram message (briefing, notice). Queued; the worker delivers it. */
export const notifyRequest = z.object({
  // Telegram caps a message at 4096 characters.
  text: z.string().min(1).max(4096),
});
export type NotifyRequest = z.infer<typeof notifyRequest>;

/** POST /api/internal/alerts — n8n W7 reports a failure; the worker sends a Telegram alert. */
export const alertRequest = z.object({
  level: z.enum(["info", "warning", "error"]).default("error"),
  error: z.string().min(1),
  workflow: z.string().optional(),
  node: z.string().optional(),
  executionId: z.string().optional(),
  runId: z.uuid().optional(),
});
export type AlertRequest = z.input<typeof alertRequest>;

export const okResponse = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof okResponse>;
