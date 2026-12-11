import { and, asc, eq, lte } from "drizzle-orm";
import type { z } from "zod";
import type { dueFollowUpsResponse } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { drafts, inboundEmails, sentMessages } from "@/lib/db/schema";
import { internalRoute } from "@/lib/internal-api";

// W6 (hourly): sent replies whose follow-up date has passed and that nobody has dealt with yet.
export const GET = internalRoute({}, async () => {
  const rows = await db
    .select({
      followUpId: sentMessages.id,
      emailId: inboundEmails.id,
      gmailThreadId: inboundEmails.gmailThreadId,
      toEmail: inboundEmails.fromEmail,
      replyTo: inboundEmails.replyTo,
      subject: inboundEmails.subject,
      sentAt: sentMessages.sentAt,
      dueAt: sentMessages.followUpDueAt,
    })
    .from(sentMessages)
    .innerJoin(drafts, eq(drafts.id, sentMessages.draftId))
    .innerJoin(inboundEmails, eq(inboundEmails.id, drafts.emailId))
    .where(and(eq(sentMessages.followUpStatus, "pending"), lte(sentMessages.followUpDueAt, new Date())))
    .orderBy(asc(sentMessages.followUpDueAt));
  const items = rows.map(({ replyTo, ...r }) => ({
    ...r,
    toEmail: replyTo ?? r.toEmail,
    sentAt: r.sentAt.toISOString(),
    dueAt: r.dueAt!.toISOString(),
  }));
  return { data: { items } satisfies z.infer<typeof dueFollowUpsResponse> };
});
