import { checkDraftRequest } from "@/lib/contracts/inbox";
import { checkAndRecordDraft } from "@/lib/inbox/check";
import { ApiError, internalRoute, pausedReply } from "@/lib/internal-api";
import { getSettings } from "@/lib/settings";

// Leads to sending, so it stops while paused, before any rule or paid review runs.
export const POST = internalRoute({ body: checkDraftRequest }, async ({ body }) => {
  if ((await getSettings()).assistantPaused) return pausedReply();
  const result = await checkAndRecordDraft(body);
  if (!result) throw new ApiError(404, "unknown_email", `No email with id "${body.emailId}".`);
  return { data: result };
});
