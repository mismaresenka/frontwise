import { and, count, eq, gte, isNull, sql as dsql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { EVAL_MESSAGE_PREFIX } from "@/lib/evals/marker";
import { approvals, drafts, inboundEmails, sentMessages } from "@/lib/db/schema";
import { getDisplayTimezone } from "@/lib/format";
import { logger } from "@/lib/logger";
import { n8nConfigured } from "@/lib/n8n/client";
import { enqueue, QUEUES } from "@/lib/queue";
import { getSettings } from "@/lib/settings";

/** Drafts approved but not yet sent: they count against the send limit, so quick approvals can't overshoot it. */
export async function approvedUnsentCount(): Promise<number> {
  return db.$count(drafts, eq(drafts.status, "approved"));
}

/** Replies sent today (calendar day in the business timezone). */
export async function sentTodayCount(): Promise<number> {
  const tz = await getDisplayTimezone();
  const [row] = await db
    .select({ n: count() })
    .from(sentMessages)
    .where(gte(sentMessages.sentAt, dsql`(date_trunc('day', now() at time zone ${tz}) at time zone ${tz})`));
  return row?.n ?? 0;
}

export type DecisionResult =
  | { ok: true; message: string }
  | { ok: false; reason: "paused" | "send_limit" | "not_awaiting" | "queue_failed"; message: string };

type Via = { telegramChatId?: string };
const NOT_AWAITING = { ok: false, reason: "not_awaiting", message: "This draft is no longer waiting for approval." } as const;

/**
 * Approve a draft: checks the pause switch and the daily send limit, records the decision, then queues an
 * approval.decided job. The worker asks n8n (W2) to send it, with retries. Shared by the dashboard and Telegram.
 */
export async function approveDraft(draftId: string, via: Via = {}): Promise<DecisionResult> {
  const settings = await getSettings();
  if (settings.assistantPaused) return { ok: false, reason: "paused", message: "The assistant is paused. Resume it to send." };
  if ((await sentTodayCount()) + (await approvedUnsentCount()) >= settings.dailySendLimit) {
    return { ok: false, reason: "send_limit", message: `Today's send limit (${settings.dailySendLimit}) is reached.` };
  }

  const [email] = await db
    .select({ gmailMessageId: inboundEmails.gmailMessageId })
    .from(drafts)
    .innerJoin(inboundEmails, eq(inboundEmails.id, drafts.emailId))
    .where(eq(drafts.id, draftId));
  // Eval drafts have no Gmail draft behind them: approving would ask W2 to send nothing.
  if (email?.gmailMessageId.startsWith(EVAL_MESSAGE_PREFIX)) return NOT_AWAITING;

  const decided = await decide(draftId, "approve", "approved", via);
  if (!decided) return NOT_AWAITING;
  const message = n8nConfigured()
    ? "Approved. Sending it through n8n."
    : "Approved. n8n isn't set up yet, so nothing will be sent (mocked).";
  return queueDecision(decided.approvalId, draftId, "approve", message);
}

/** Reject a draft: records the decision; the email stays in the dashboard. */
export async function rejectDraft(draftId: string, via: Via = {}): Promise<DecisionResult> {
  const decided = await decide(draftId, "reject", "rejected", via);
  if (!decided) return NOT_AWAITING;
  return queueDecision(decided.approvalId, draftId, "reject", "Rejected. The email stays in the inbox.");
}

async function queueDecision(approvalId: string, draftId: string, decision: "approve" | "reject", message: string): Promise<DecisionResult> {
  try {
    await enqueue(QUEUES.approvalDecided, { approvalId, draftId, decision });
    return { ok: true, message };
  } catch (err) {
    logger.error({ err, draftId, decision }, "could not queue approval.decided");
    // A rejection is complete without the job (it only tidies the Telegram message); an approval isn't sent without it.
    if (decision === "reject") return { ok: true, message };
    return { ok: false, reason: "queue_failed", message: "Approved, but the send couldn't be queued. Check the database and the worker." };
  }
}

/**
 * Moves an awaiting draft to its decided status in one transaction. The status check in the UPDATE makes a
 * double click (or Telegram and the dashboard at once) decide only once.
 */
async function decide(draftId: string, decision: "approve" | "reject", status: "approved" | "rejected", via: Via) {
  return db.transaction(async (tx) => {
    const [draft] = await tx
      .update(drafts)
      .set({ status })
      .where(and(eq(drafts.id, draftId), eq(drafts.status, "awaiting_approval")))
      .returning();
    if (!draft) return null;
    const now = new Date();
    const values = { decision, decidedAt: now, telegramChatId: via.telegramChatId };
    const [pending] = await tx
      .update(approvals)
      .set(values)
      .where(and(eq(approvals.draftId, draftId), isNull(approvals.decision)))
      .returning({ id: approvals.id });
    // A dashboard decision on a draft whose approval was never requested (or was answered with Edit) gets its own row.
    const [created] = pending ? [] : await tx.insert(approvals).values({ draftId, ...values }).returning({ id: approvals.id });
    await tx.update(inboundEmails).set({ status }).where(eq(inboundEmails.id, draft.emailId));
    return { draft, approvalId: (pending ?? created)!.id };
  });
}
