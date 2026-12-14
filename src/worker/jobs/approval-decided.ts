import type { ApprovalDecidedJob } from "@/lib/contracts/jobs";
import { sentTodayCount } from "@/lib/inbox/approve";
import { logger } from "@/lib/logger";
import { callWebhook } from "@/lib/n8n/client";
import { enqueue, QUEUES } from "@/lib/queue";
import { getSettings } from "@/lib/settings";
import { loadApproval } from "../telegram/approval-data";

export type ApprovalDecidedDeps = {
  webhook?: typeof callWebhook;
  queue?: typeof enqueue;
};

/**
 * approval.decided: for an approval, asks n8n W2 to send the draft (a throw is retried with backoff). Then it
 * queues a Telegram update so the approval message shows the decision, whichever screen it was made on.
 */
export async function handleApprovalDecided(
  job: ApprovalDecidedJob,
  { webhook = callWebhook, queue = enqueue }: ApprovalDecidedDeps = {},
): Promise<void> {
  const row = await loadApproval(job.approvalId);
  if (!row) return logger.warn({ ...job }, "decided approval no longer exists");
  const { approval, draft, email } = row;

  if (job.decision === "approve") {
    // Only an approved draft is sent. After W2 records it (status "sent"), a retried job does nothing; and Gmail
    // deletes a sent draft, so W2 itself can't send the same gmailDraftId twice.
    if (draft.status === "approved") {
      // Checked again here, right before sending: the owner may have paused since approving, and a retry may run
      // later. A throw retries, then becomes a failed run with an alert, retryable from the Runs page.
      const settings = await getSettings();
      if (settings.assistantPaused) throw new Error("Not sent: the assistant is paused. Retry this run from Runs once you resume.");
      if ((await sentTodayCount()) >= settings.dailySendLimit) {
        throw new Error(`Not sent: today's send limit (${settings.dailySendLimit}) is reached. Retry this run from Runs tomorrow.`);
      }
      const result = await webhook("send-approved-draft", {
        draftId: draft.id,
        gmailDraftId: draft.gmailDraftId,
        threadId: email.gmailThreadId,
      });
      if (result.mocked) logger.warn({ draftId: draft.id }, "n8n not configured: approved draft not sent (mocked)");
    } else {
      logger.info({ draftId: draft.id, status: draft.status }, "approved draft is no longer 'approved'; not sending");
    }
  }

  if (approval.telegramMessageId)
    await queue(QUEUES.telegramSend, {
      kind: "decision_update",
      approvalId: approval.id,
      requestId: job.requestId,
    });
}
