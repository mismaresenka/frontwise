"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { retryRun, type RetryState } from "../actions";

export function RetryButton({ runId }: { runId: string }) {
  // The run id travels as a form field: with .bind(), a no-JS post's response stream never finished
  // (root cause not pinned down). This version was checked without JS on 2026-12-11.
  const [state, action, pending] = useActionState<RetryState, FormData>(retryRun, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="runId" value={runId} />
      <Button type="submit" disabled={pending}>
        {pending ? "Retrying…" : "Retry"}
      </Button>
      <p role="status" className={state.ok === false ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
        {state.message}
      </p>
    </form>
  );
}
