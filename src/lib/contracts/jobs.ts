import { z } from "zod";

/**
 * Job payloads on the pg-boss queues (BUILD_PLAN Phase 4). Next.js and the worker enqueue them; the worker parses
 * every job with these schemas before acting on it.
 */
const base = { requestId: z.string().optional() };

/** telegram.send: one message to the owner. */
export const telegramSendJob = z.discriminatedUnion("kind", [
  // Ask the owner to approve a draft (POST /api/internal/approvals).
  z.object({ kind: z.literal("approval"), approvalId: z.uuid(), ...base }),
  // A briefing or notice from n8n (POST /api/internal/notify). Sent as plain text.
  z.object({
    kind: z.literal("notify"),
    text: z.string().min(1).max(4096),
    ...base,
  }),
  // A draft was decided: edit its approval message to show the outcome and drop the buttons.
  z.object({
    kind: z.literal("decision_update"),
    approvalId: z.uuid(),
    ...base,
  }),
]);
export type TelegramSendJob = z.infer<typeof telegramSendJob>;

/** approval.decided: the owner approved or rejected a draft (dashboard or Telegram). Approve asks n8n W2 to send. */
export const approvalDecidedJob = z.object({
  approvalId: z.uuid(),
  draftId: z.uuid(),
  decision: z.enum(["approve", "reject"]),
  ...base,
});
export type ApprovalDecidedJob = z.infer<typeof approvalDecidedJob>;

/** alerts.notify: deliver a stored alert (POST /api/internal/alerts). */
export const alertsNotifyJob = z.object({ alertId: z.uuid(), ...base });
export type AlertsNotifyJob = z.infer<typeof alertsNotifyJob>;
