import { and, count, eq, gte, isNull, sql as dsql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { approvals, drafts, inboundEmails, sentMessages } from "@/lib/db/schema";
import { getDisplayTimezone } from "@/lib/format";
import { logger } from "@/lib/logger";
import { callWebhook } from "@/lib/n8n/client";
import { getSettings } from "@/lib/settings";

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
  | { ok: false; reason: "paused" | "send_limit" | "not_awaiting" | "webhook_failed"; message: string };

/**
 * Approve a draft: checks the pause switch and the daily send limit, records the decision, then asks n8n
 * (W2) to send it. Shared by the dashboard and, from Phase 4, the Telegram bot.
 */
export async function approveDraft(draftId: string, via: { telegramChatId?: string } = {}): Promise<DecisionResult> {
  const settings = await getSettings();
  if (settings.assistantPaused) return { ok: false, reason: "paused", message: "The assistant is paused. Resume it in Settings to send." };
  if ((await sentTodayCount()) >= settings.dailySendLimit) {
    return { ok: false, reason: "send_limit", message: `Today's send limit (${settings.dailySendLimit}) is reached.` };
  }

  const decided = await decide(draftId, "approve", "approved", via);
  if (!decided) return { ok: false, reason: "not_awaiting", message: "This draft is no longer waiting for approval." };

  try {
    const result = await callWebhook("send-approved-draft", {
      draftId,
      gmailDraftId: decided.draft.gmailDraftId,
      threadId: decided.email.gmailThreadId,
    });
    return {
      ok: true,
      message: result.mocked
        ? "Approved. n8n isn't set up yet, so nothing was sent (mocked)."
        : "Approved. n8n is sending it now.",
    };
  } catch (err) {
    // The approval stands; W2 can be retried. Nothing was sent.
    logger.error({ err, draftId }, "send-approved-draft webhook failed");
    return { ok: false, reason: "webhook_failed", message: "Approved, but n8n didn't accept the send. Check n8n, then retry." };
  }
}

/** Reject a draft: records the decision; the email stays in the dashboard. */
export async function rejectDraft(draftId: string, via: { telegramChatId?: string } = {}): Promise<DecisionResult> {
  const decided = await decide(draftId, "reject", "rejected", via);
  return decided
    ? { ok: true, message: "Rejected. The email stays in the inbox." }
    : { ok: false, reason: "not_awaiting", message: "This draft is no longer waiting for approval." };
}

/**
 * Moves an awaiting draft to its decided status in one transaction. The status check in the UPDATE makes a
 * double click (or Telegram and the dashboard at once) decide only once.
 */
async function decide(
  draftId: string,
  decision: "approve" | "reject",
  status: "approved" | "rejected",
  via: { telegramChatId?: string },
) {
  return db.transaction(async (tx) => {
    const [draft] = await tx
      .update(drafts)
      .set({ status })
      .where(and(eq(drafts.id, draftId), eq(drafts.status, "awaiting_approval")))
      .returning();
    if (!draft) return null;
    const now = new Date();
    const [pending] = await tx
      .update(approvals)
      .set({ decision, decidedAt: now, telegramChatId: via.telegramChatId })
      .where(and(eq(approvals.draftId, draftId), isNull(approvals.decision)))
      .returning({ id: approvals.id });
    if (!pending) {
      await tx.insert(approvals).values({ draftId, decision, decidedAt: now, telegramChatId: via.telegramChatId });
    }
    const [email] = await tx.update(inboundEmails).set({ status }).where(eq(inboundEmails.id, draft.emailId)).returning();
    return { draft, email: email! };
  });
}
