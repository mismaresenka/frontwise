import { eq } from "drizzle-orm";
import type { OkResponse } from "@/lib/contracts/notify";
import { recordSentRequest } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { businesses, drafts, inboundEmails, sentMessages } from "@/lib/db/schema";
import { ApiError, internalRoute } from "@/lib/internal-api";

const DAY_MS = 24 * 60 * 60 * 1000;

// W2 sent the approved draft. Never paused: it records what already happened. Idempotent per draft, so a
// retried W2 doesn't schedule two follow-ups.
export const POST = internalRoute({ body: recordSentRequest }, async ({ body }) => {
  const [row] = await db
    .select({ draft: drafts, settings: businesses.settings })
    .from(drafts)
    .innerJoin(inboundEmails, eq(inboundEmails.id, drafts.emailId))
    .innerJoin(businesses, eq(businesses.id, inboundEmails.businessId))
    .where(eq(drafts.id, body.draftId));
  if (!row) throw new ApiError(404, "unknown_draft", `No draft with id "${body.draftId}".`);
  if (row.draft.status !== "approved" && row.draft.status !== "sent") {
    throw new ApiError(409, "draft_not_approved", `Draft is "${row.draft.status}"; only approved drafts can be sent.`);
  }

  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: sentMessages.id }).from(sentMessages).where(eq(sentMessages.draftId, body.draftId));
    if (existing) return;
    const sentAt = body.sentAt ? new Date(body.sentAt) : new Date();
    await tx.insert(sentMessages).values({
      draftId: body.draftId,
      gmailMessageId: body.gmailMessageId,
      sentAt,
      followUpDueAt: new Date(sentAt.getTime() + row.settings.followUpDays * DAY_MS),
    });
    await tx.update(drafts).set({ status: "sent" }).where(eq(drafts.id, body.draftId));
    await tx.update(inboundEmails).set({ status: "sent" }).where(eq(inboundEmails.id, row.draft.emailId));
  });
  return { data: { ok: true } satisfies OkResponse };
});
