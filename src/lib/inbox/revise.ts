import { and, eq, isNull, TransactionRollbackError } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { approvals, drafts, inboundEmails } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { callWebhook, n8nConfigured } from "@/lib/n8n/client";
import { getSettings } from "@/lib/settings";

export type RevisionResult = { ok: boolean; message: string };

/** A pending approval whose draft still waits for a decision, or null. */
export async function findPendingApproval(approvalId: string) {
  const [row] = await db
    .select({ approval: approvals, draft: drafts })
    .from(approvals)
    .innerJoin(drafts, eq(drafts.id, approvals.draftId))
    .where(and(eq(approvals.id, approvalId), isNull(approvals.decision), eq(drafts.status, "awaiting_approval")));
  return row ?? null;
}

/**
 * The owner asked for changes: records the "edit" decision and the instructions, moves the email to drafting,
 * then asks n8n (W3) to revise. W3 records the new version (the old one becomes superseded) and requests a new
 * approval. The old draft stays awaiting_approval, so the dashboard can still approve it if W3 fails.
 *
 * Called once from the bot, not from a retried job: W3 isn't idempotent, so a retry could create two revisions.
 */
export async function requestRevision(
  approvalId: string,
  instructions: string,
  via: { telegramChatId?: string } = {},
  { webhook = callWebhook, n8nReady = n8nConfigured() }: { webhook?: typeof callWebhook; n8nReady?: boolean } = {},
): Promise<RevisionResult> {
  // Without n8n no revision can come back, so nothing is recorded and the draft stays approvable.
  if (!n8nReady) {
    return { ok: false, message: "n8n isn't set up yet, so drafts can't be revised (mocked). Nothing changed: approve or reject it instead." };
  }
  if ((await getSettings()).assistantPaused) {
    return {
      ok: false,
      message: "The assistant is paused, so drafts can't be revised. Send /resume first.",
    };
  }
  const decided = await db
    .transaction(async (tx) => {
      const [approval] = await tx
        .update(approvals)
        .set({
          decision: "edit",
          decidedAt: new Date(),
          telegramChatId: via.telegramChatId,
        })
        .where(and(eq(approvals.id, approvalId), isNull(approvals.decision)))
        .returning();
      if (!approval) return null;
      const [draft] = await tx
        .update(drafts)
        .set({ revisionInstructions: instructions })
        .where(and(eq(drafts.id, approval.draftId), eq(drafts.status, "awaiting_approval")))
        .returning();
      if (!draft) {
        tx.rollback(); // decided elsewhere in the meantime: leave the approval as it was
        return null;
      }
      const [email] = await tx
        .update(inboundEmails)
        .set({ status: "drafting" })
        .where(eq(inboundEmails.id, draft.emailId))
        .returning();
      return { draft, email: email! };
    })
    .catch((err: unknown) => {
      if (err instanceof TransactionRollbackError) return null;
      throw err;
    });
  if (!decided)
    return {
      ok: false,
      message: "This draft is no longer waiting for approval.",
    };

  const { draft, email } = decided;
  try {
    // W3 has no other way to look up the email or the current draft, so it gets both here.
    await webhook("revise-draft", {
      draftId: draft.id,
      emailId: email.id,
      instructions,
      email: {
        fromEmail: email.fromEmail,
        fromName: email.fromName,
        replyTo: email.replyTo,
        subject: email.subject,
        bodyText: email.bodyText,
        gmailThreadId: email.gmailThreadId,
      },
      draft: { body: draft.bodyText, citations: draft.citations, gmailDraftId: draft.gmailDraftId },
    });
    return {
      ok: true,
      message: "Got it. Revising the draft; the new version will arrive here for approval.",
    };
  } catch (err) {
    logger.error({ err, draftId: draft.id }, "revise-draft webhook failed");
    return {
      ok: false,
      message: "n8n didn't accept the revision. The old draft can still be approved in the dashboard.",
    };
  }
}
