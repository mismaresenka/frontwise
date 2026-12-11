"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ModelJob, ModelsByJob } from "@/config/models";
import { saveSettings, type SettingsState } from "./actions";

const JOB_LABELS: Record<ModelJob, string> = {
  inbox_agent: "Inbox agent (sort and draft)",
  revise: "Draft revision",
  safety_review: "Safety review (different provider from drafting)",
  front_desk_chat: "Front desk chat",
  briefing: "Morning briefing",
};

type Initial = {
  assistantPaused: boolean;
  dailySendLimit: number;
  dailySpendCapUsd: number;
  models: ModelsByJob;
  fallbackModels: ModelsByJob;
};

function Field({
  name,
  label,
  hint,
  error,
  ...input
}: { name: string; label: string; hint?: string; error?: string } & React.ComponentProps<typeof Input>) {
  const describedBy = [hint && `${name}-hint`, error && `${name}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="grid gap-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
      {hint && (
        <p id={`${name}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${name}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function SettingsForm({ initial }: { initial: Initial }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettings, {});
  // After a failed save, show what the owner typed; otherwise the saved values.
  const value = (key: string, saved: string) => state.values?.[key] ?? saved;
  const errors = state.errors ?? {};

  return (
    <form action={action} className="grid gap-8">
      <fieldset className="grid gap-3 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium">Assistant</legend>
        <div className="flex items-start gap-3">
          <input
            id="assistantPaused"
            name="assistantPaused"
            type="checkbox"
            defaultChecked={state.values ? state.values.assistantPaused === "on" : initial.assistantPaused}
            className="mt-1 size-4 accent-foreground"
            aria-describedby="assistantPaused-hint"
          />
          <div className="grid gap-1">
            <Label htmlFor="assistantPaused">Pause the assistant</Label>
            <p id="assistantPaused-hint" className="text-sm text-muted-foreground">
              While paused, new emails are saved but nothing is drafted or sent. Alerts still reach you.
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-medium">Limits</legend>
        <Field
          name="dailySendLimit"
          label="Daily send limit"
          hint="Most replies sent per day."
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          defaultValue={value("dailySendLimit", String(initial.dailySendLimit))}
          error={errors.dailySendLimit}
        />
        <Field
          name="dailySpendCapUsd"
          label="Daily spending cap (USD)"
          hint="AI calls stop for the day once reached."
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          defaultValue={value("dailySpendCapUsd", String(initial.dailySpendCapUsd))}
          error={errors.dailySpendCapUsd}
        />
      </fieldset>

      <fieldset className="grid gap-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium">Model per job</legend>
        <p className="text-sm text-muted-foreground">
          OpenRouter model ids, e.g. x-ai/grok-4.3. The fallback is tried once when the model errors; pick one from a
          different provider so an outage doesn&apos;t stop the job. Leave empty to unset.
        </p>
        {(Object.keys(JOB_LABELS) as ModelJob[]).map((job) => (
          <div key={job} className="grid gap-4 sm:grid-cols-2">
            <Field
              name={`model.${job}`}
              label={JOB_LABELS[job]}
              autoComplete="off"
              spellCheck={false}
              defaultValue={value(`model.${job}`, initial.models[job] ?? "")}
              error={errors[`model.${job}`]}
            />
            <Field
              name={`fallback.${job}`}
              label={`Fallback: ${JOB_LABELS[job]}`}
              autoComplete="off"
              spellCheck={false}
              defaultValue={value(`fallback.${job}`, initial.fallbackModels[job] ?? "")}
              error={errors[`fallback.${job}`]}
            />
          </div>
        ))}
      </fieldset>

      <div className="flex items-center gap-4">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save settings"}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && "Settings saved."}
          {state.status === "invalid" && "Fix the highlighted fields and save again."}
        </p>
      </div>
    </form>
  );
}
