"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { Fault } from "@/lib/faults";
import { type FaultsState, saveFaults } from "./actions";

const FAULT_TEXT: Record<Fault, { label: string; hint: string }> = {
  knowledge_search: {
    label: "Knowledge search fails",
    hint: "The search endpoint answers 503. n8n retries it, then W1 fails and W7 alerts you.",
  },
  check_draft: {
    label: "Safety check fails",
    hint: "The check-draft endpoint answers 503. n8n retries it, then W1 fails and W7 alerts you.",
  },
  telegram_send: {
    label: "Telegram messages fail",
    hint: "Approval and notice messages fail and retry for about 2.5 minutes, then become a failed run. Alerts still arrive.",
  },
};

export function FailureSwitchForm({ initial }: { initial: Partial<Record<Fault, boolean>> }) {
  const [state, action, pending] = useActionState<FaultsState, FormData>(saveFaults, {});

  return (
    <form action={action} className="grid gap-4 rounded-lg border border-dashed p-4">
      <div className="grid gap-1">
        <h2 className="text-sm font-medium">Failure switch (development only)</h2>
        <p className="text-sm text-muted-foreground">
          Forces a step to fail so you can watch the retries, the failed run, the alert and a manual retry. A fault stays
          on until you switch it off. It is ignored in production.
        </p>
      </div>
      {(Object.keys(FAULT_TEXT) as Fault[]).map((fault) => (
        <div key={fault} className="flex items-start gap-3">
          <input
            id={`fault-${fault}`}
            name={fault}
            type="checkbox"
            defaultChecked={initial[fault] === true}
            className="mt-1 size-4 accent-destructive"
            aria-describedby={`fault-${fault}-hint`}
          />
          <div className="grid gap-1">
            <Label htmlFor={`fault-${fault}`}>{FAULT_TEXT[fault].label}</Label>
            <p id={`fault-${fault}-hint`} className="text-sm text-muted-foreground">
              {FAULT_TEXT[fault].hint}
            </p>
          </div>
        </div>
      ))}
      <div className="flex items-center gap-4">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save failure switch"}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && "Failure switch saved."}
          {state.status === "unavailable" && "The failure switch is off in production."}
        </p>
      </div>
    </form>
  );
}
