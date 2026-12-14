import { checkDraftRequest } from "@/lib/contracts/inbox";
import { checkAndRecordDraft, draftingModelFor } from "@/lib/inbox/check";
import { faultMessage, faultOn } from "@/lib/faults";
import { ApiError, internalRoute, pausedReply } from "@/lib/internal-api";
import { getSettings } from "@/lib/settings";

// Leads to sending, so it stops while paused, before any rule or paid review runs.
export const POST = internalRoute({ body: checkDraftRequest }, async ({ body }) => {
  if ((await getSettings()).assistantPaused) return pausedReply();
  if (await faultOn("check_draft")) throw new ApiError(503, "injected_fault", faultMessage("check_draft"));
  const model = body.model ?? (await draftingModelFor(body.emailId));
  if (!model) {
    throw new ApiError(
      400,
      "unknown_draft_model",
      "Send `model`: no AI proxy run has answered for this email, so the drafting model is unknown.",
    );
  }
  const result = await checkAndRecordDraft({ ...body, model });
  if (!result) throw new ApiError(404, "unknown_email", `No email with id "${body.emailId}".`);
  return { data: result };
});
