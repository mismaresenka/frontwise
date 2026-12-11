"use client";

import { useActionState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type SearchState, testSearch } from "./actions";

export function SearchBox() {
  const [state, action, pending] = useActionState<SearchState, FormData>(testSearch, {});
  return (
    <section aria-labelledby="search-heading" className="grid gap-4 rounded-lg border p-4">
      <h2 id="search-heading" className="text-lg font-semibold">
        Test a search
      </h2>
      <form action={action} className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-64 flex-1 gap-2">
          <Label htmlFor="query">Question, as a customer would ask it</Label>
          <Input id="query" name="query" defaultValue={state.query} placeholder="How do I cancel my membership?" />
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Searching…" : "Search"}
        </Button>
      </form>
      <p role="status" className="text-sm text-muted-foreground">
        {state.message}
      </p>
      {state.results && state.results.length > 0 && (
        <ol className="grid gap-3" aria-label={`Ranked chunks for "${state.query}"`}>
          {state.results.map((r, i) => (
            <li key={r.chunkId} className="grid gap-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">
                  {i + 1}. {r.documentTitle}
                  {r.heading && <span className="text-muted-foreground"> › {r.heading}</span>}
                </span>
                {r.superseded && <Badge variant="outline">outdated</Badge>}
                {r.effectiveDate && <span className="text-muted-foreground">effective {r.effectiveDate}</span>}
                <span className="ml-auto tabular-nums text-muted-foreground">score {r.score.toFixed(4)}</span>
              </div>
              <p className="text-sm whitespace-pre-wrap">{r.content}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
