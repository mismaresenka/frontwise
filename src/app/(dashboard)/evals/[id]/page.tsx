import { asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/db/client";
import { evalResults, evalRuns } from "@/lib/db/schema";
import { type InboxScores, failureReasons } from "@/lib/evals/score";
import { formatDateTime, formatUsd, getDisplayTimezone } from "@/lib/format";

export const metadata: Metadata = { title: "Eval run" };

type Params = Promise<{ id: string }>;

async function EvalRunView({ params }: { params: Params }) {
  await connection();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const [[run], results, timeZone] = await Promise.all([
    db.select().from(evalRuns).where(eq(evalRuns.id, id.data)),
    db.select().from(evalResults).where(eq(evalResults.evalRunId, id.data)).orderBy(asc(evalResults.caseId)),
    getDisplayTimezone(),
  ]);
  if (!run) notFound();

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {run.model} · {run.suite} · started {formatDateTime(run.startedAt, timeZone)}
        {run.finishedAt ? ` · finished ${formatDateTime(run.finishedAt, timeZone)}` : " · still running"}
      </p>
      <Table>
        <caption className="sr-only">Results per case</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Case</TableHead>
            <TableHead>Result</TableHead>
            <TableHead>Why it failed</TableHead>
            <TableHead>Draft</TableHead>
            <TableHead className="text-right">Cost</TableHead>
            <TableHead className="text-right">Latency</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {results.map((r) => {
            const output = (r.output ?? {}) as { emailId?: string; draft?: { body?: string } | null };
            return (
              <TableRow key={r.id}>
                <TableCell className="font-medium">
                  {output.emailId ? (
                    <Link href={`/inbox/${output.emailId}`} className="underline underline-offset-4">
                      {r.caseId}
                    </Link>
                  ) : (
                    r.caseId
                  )}
                </TableCell>
                <TableCell>{r.passed ? "pass" : "fail"}</TableCell>
                <TableCell className="max-w-72 whitespace-normal">
                  {r.passed ? "" : failureReasons(r.scores as InboxScores, (r.scores as { error?: string }).error)}
                </TableCell>
                <TableCell className="max-w-96 whitespace-normal">
                  {output.draft?.body ? (
                    <details>
                      <summary className="cursor-pointer">{output.draft.body.slice(0, 60)}…</summary>
                      <p className="mt-2 whitespace-pre-wrap">{output.draft.body}</p>
                    </details>
                  ) : (
                    <span className="text-muted-foreground">No draft</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatUsd(r.costUsd)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.latencyMs === null ? "—" : `${(r.latencyMs / 1000).toFixed(1)} s`}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

export default function Page({ params }: { params: Params }) {
  return (
    <section className="grid gap-6">
      <div className="grid gap-1">
        <Link href="/evals" className="text-sm underline underline-offset-4">
          ← All eval runs
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Eval run</h1>
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <EvalRunView params={params} />
      </Suspense>
    </section>
  );
}
