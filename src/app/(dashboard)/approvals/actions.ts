"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { approveDraft, rejectDraft } from "@/lib/inbox/approve";
import { requireOwner } from "@/lib/supabase/server";

export type DecisionState = { ok?: boolean; message?: string };

/** Approve or reject from the dashboard; the clicked button's name="decision" says which. */
export async function decideDraft(_prev: DecisionState, formData: FormData): Promise<DecisionState> {
  await requireOwner();
  const draftId = z.uuid().safeParse(formData.get("draftId"));
  const decision = formData.get("decision");
  if (!draftId.success || (decision !== "approve" && decision !== "reject")) return { ok: false, message: "Something went wrong. Reload the page." };
  const result = decision === "approve" ? await approveDraft(draftId.data) : await rejectDraft(draftId.data);
  revalidatePath("/approvals");
  revalidatePath("/inbox", "layout");
  return { ok: result.ok, message: result.message };
}
