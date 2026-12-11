import { and, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import { requestApprovalRequest, type requestApprovalResponse } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { approvals, drafts, inboundEmails } from "@/lib/db/schema";
import { ApiError, internalRoute, pausedReply } from "@/lib/internal-api";
import { enqueue, QUEUES } from "@/lib/queue";
import { getSettings } from "@/lib/settings";

// Asks the owner to approve: records a pending approval and queues the Telegram message (sent by the
// worker from Phase 4). Idempotent: asking twice for the same draft returns the same approval.
export const POST = internalRoute({ body: requestApprovalRequest }, async ({ body, requestId }) => {
  if ((await getSettings()).assistantPaused) return pausedReply();
  const [draft] = await db.select().from(drafts).where(eq(drafts.id, body.draftId));
  if (!draft) throw new ApiError(404, "unknown_draft", `No draft with id "${body.draftId}".`);
  if (draft.status !== "awaiting_approval") {
    throw new ApiError(409, "draft_not_approvable", `Draft is "${draft.status}"; only checked, passing drafts can be approved.`);
  }

  const approval = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.draftId, draft.id), isNull(approvals.decision)));
    if (existing) return { id: existing.id, created: false };
    const [created] = await tx.insert(approvals).values({ draftId: draft.id }).returning({ id: approvals.id });
    await tx.update(inboundEmails).set({ status: "awaiting_approval" }).where(eq(inboundEmails.id, draft.emailId));
    return { id: created!.id, created: true };
  });
  if (approval.created) await enqueue(QUEUES.telegramSend, { kind: "approval", approvalId: approval.id, requestId });
  return { status: approval.created ? 201 : 200, data: { approvalId: approval.id } satisfies z.infer<typeof requestApprovalResponse> };
});
