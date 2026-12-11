"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type FormState, uploadDocument } from "./actions";

export function UploadForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(uploadDocument, {});
  return (
    <form action={action} className="grid gap-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Upload a document</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor="file">File</Label>
          <Input id="file" name="file" type="file" accept=".pdf,.md,.markdown,.txt,.csv" required aria-describedby="file-hint" />
          <p id="file-hint" className="text-sm text-muted-foreground">
            PDF, Markdown, text or CSV, up to 10 MB. Indexing starts right away.
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="title">Title (optional)</Label>
          <Input id="title" name="title" placeholder="Defaults to the file name" maxLength={200} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="effectiveDate">Effective date (optional)</Label>
          <Input id="effectiveDate" name="effectiveDate" type="date" />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <input id="superseded" name="superseded" type="checkbox" className="size-4 accent-foreground" />
        <Label htmlFor="superseded">This document is outdated (it still shows in search, ranked lower)</Label>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={pending}>
          {pending ? "Uploading and indexing…" : "Upload"}
        </Button>
        <p role="status" className={state.ok === false ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {state.message}
        </p>
      </div>
    </form>
  );
}
