import { eq } from "drizzle-orm";
import type { z } from "zod";
import { recordDraftRequest, type recordDraftResponse } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { drafts } from "@/lib/db/schema";
import { ApiError, internalRoute, pausedReply } from "@/lib/internal-api";
import { getSettings } from "@/lib/settings";

// W1/W3 saved the checked draft in Gmail: remember its id so W2 can send exactly that draft. Like /emails,
// the id is saved even while paused (nothing is lost), then 423 tells n8n to stop before asking for approval.
export const POST = internalRoute({ body: recordDraftRequest }, async ({ body }) => {
  const [draft] = await db
    .update(drafts)
    .set({ gmailDraftId: body.gmailDraftId })
    .where(eq(drafts.id, body.draftId))
    .returning({ id: drafts.id, status: drafts.status });
  if (!draft) throw new ApiError(404, "unknown_draft", `No draft with id "${body.draftId}".`);
  if ((await getSettings()).assistantPaused) return pausedReply({ draftId: draft.id });
  return { data: { draftId: draft.id, status: draft.status } satisfies z.infer<typeof recordDraftResponse> };
});
