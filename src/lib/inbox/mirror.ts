import { eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { businesses, inboundEmails } from "@/lib/db/schema";
import { ApiError } from "@/lib/internal-api";

/** The business by slug, and checks that a source email (if given) belongs to it. */
export async function resolveBusiness(slug: string, sourceEmailId?: string): Promise<string> {
  const [business] = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.slug, slug));
  if (!business) throw new ApiError(404, "unknown_business", `No business with slug "${slug}".`);
  if (sourceEmailId) {
    const [email] = await db.select({ businessId: inboundEmails.businessId }).from(inboundEmails).where(eq(inboundEmails.id, sourceEmailId));
    if (email?.businessId !== business.id) throw new ApiError(404, "unknown_email", `No email with id "${sourceEmailId}".`);
  }
  return business.id;
}
