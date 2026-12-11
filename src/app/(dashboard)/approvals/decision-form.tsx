"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { type DecisionState, decideDraft } from "./actions";

export function DecisionForm({ draftId, subject }: { draftId: string; subject: string }) {
  const [state, action, pending] = useActionState<DecisionState, FormData>(decideDraft, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="draftId" value={draftId} />
      <Button type="submit" name="decision" value="approve" disabled={pending} aria-label={`Approve the reply to: ${subject}`}>
        Approve
      </Button>
      <Button type="submit" name="decision" value="reject" variant="outline" disabled={pending} aria-label={`Reject the reply to: ${subject}`}>
        Reject
      </Button>
      <p role="status" className={state.ok === false ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
        {pending ? "Saving…" : state.message}
      </p>
    </form>
  );
}
