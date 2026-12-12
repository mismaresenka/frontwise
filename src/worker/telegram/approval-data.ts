import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { approvals, drafts, inboundEmails } from "@/lib/db/schema";
import type { ApprovalView } from "./format";

/** An approval with its draft and email, or null if it doesn't exist (any more). */
export async function loadApproval(approvalId: string) {
  const [row] = await db
    .select({ approval: approvals, draft: drafts, email: inboundEmails })
    .from(approvals)
    .innerJoin(drafts, eq(drafts.id, approvals.draftId))
    .innerJoin(inboundEmails, eq(inboundEmails.id, drafts.emailId))
    .where(eq(approvals.id, approvalId));
  return row ?? null;
}
export type ApprovalRow = NonNullable<Awaited<ReturnType<typeof loadApproval>>>;

export const toView = ({ draft, email }: ApprovalRow): ApprovalView => ({
  fromName: email.fromName,
  fromEmail: email.fromEmail,
  subject: email.subject,
  summary: email.summary,
  draftBody: draft.bodyText,
  version: draft.version,
});
