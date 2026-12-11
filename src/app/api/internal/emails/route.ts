import { eq } from "drizzle-orm";
import { registerEmailRequest, type RegisterEmailResponse } from "@/lib/contracts/emails";
import type { PausedBody } from "@/lib/contracts/errors";
import { db } from "@/lib/db/client";
import { businesses, inboundEmails } from "@/lib/db/schema";
import { ApiError, internalRoute } from "@/lib/internal-api";
import { getSettings } from "@/lib/settings";

export const POST = internalRoute({ body: registerEmailRequest }, async ({ body }) => {
  const { businessSlug, receivedAt, ...email } = body;
  const [business] = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.slug, businessSlug));
  if (!business) throw new ApiError(404, "unknown_business", `No business with slug "${businessSlug}".`);

  // The unique constraint on gmail_message_id makes this safe even if n8n retries concurrently.
  const [inserted] = await db
    .insert(inboundEmails)
    .values({ ...email, businessId: business.id, receivedAt: new Date(receivedAt) })
    .onConflictDoNothing({ target: inboundEmails.gmailMessageId })
    .returning({ id: inboundEmails.id });

  if (!inserted) {
    const [existing] = await db
      .select({ id: inboundEmails.id })
      .from(inboundEmails)
      .where(eq(inboundEmails.gmailMessageId, email.gmailMessageId));
    if (!existing) throw new Error("conflict on gmail_message_id but no row found");
    return { data: { status: "duplicate", emailId: existing.id } satisfies RegisterEmailResponse };
  }

  // Paused: keep the email (nothing is lost) but tell n8n to stop this run.
  if ((await getSettings()).assistantPaused) {
    return { status: 423, data: { paused: true, emailId: inserted.id } satisfies PausedBody };
  }
  return { data: { status: "new", emailId: inserted.id } satisfies RegisterEmailResponse };
});
