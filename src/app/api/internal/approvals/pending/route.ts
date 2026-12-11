import { asc, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import type { pendingApprovalsResponse } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { approvals, drafts, inboundEmails } from "@/lib/db/schema";
import { internalRoute } from "@/lib/internal-api";

// For the morning briefing (W5): approvals the owner hasn't decided yet, oldest first.
export const GET = internalRoute({}, async () => {
  const rows = await db
    .select({
      approvalId: approvals.id,
      draftId: drafts.id,
      emailId: inboundEmails.id,
      fromEmail: inboundEmails.fromEmail,
      fromName: inboundEmails.fromName,
      subject: inboundEmails.subject,
      summary: inboundEmails.summary,
      requestedAt: approvals.createdAt,
    })
    .from(approvals)
    .innerJoin(drafts, eq(drafts.id, approvals.draftId))
    .innerJoin(inboundEmails, eq(inboundEmails.id, drafts.emailId))
    .where(isNull(approvals.decision))
    .orderBy(asc(approvals.createdAt));
  const items = rows.map((r) => ({ ...r, requestedAt: r.requestedAt.toISOString() }));
  return { data: { items } satisfies z.infer<typeof pendingApprovalsResponse> };
});
