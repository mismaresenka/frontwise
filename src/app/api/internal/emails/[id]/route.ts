import { eq } from "drizzle-orm";
import type { z } from "zod";
import { classifyEmailRequest, type classifyEmailResponse } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { inboundEmails } from "@/lib/db/schema";
import { ApiError, internalRoute, uuidParam } from "@/lib/internal-api";

// Saves W1's classification. Not paused: it records what the agent decided and sends nothing.
export const PATCH = internalRoute({ body: classifyEmailRequest }, async ({ body, params }) => {
  const id = uuidParam(params.id, "email");
  const status =
    body.category === "spam" ? "spam" : !body.needsReply || body.category === "newsletter" ? "no_reply_needed" : "drafting";
  const [updated] = await db
    .update(inboundEmails)
    .set({
      category: body.category,
      urgency: body.urgency,
      needsReply: body.needsReply,
      summary: body.summary,
      extracted: { ...body.extracted, ...(body.confidence === undefined ? {} : { confidence: body.confidence }) },
      status,
    })
    .where(eq(inboundEmails.id, id))
    .returning({ id: inboundEmails.id });
  if (!updated) throw new ApiError(404, "unknown_email", `No email with id "${id}".`);
  return { data: { ok: true, status } satisfies z.infer<typeof classifyEmailResponse> };
});
