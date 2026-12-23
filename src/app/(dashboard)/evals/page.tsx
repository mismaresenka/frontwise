import { desc, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/db/client";
import { evalResults, evalRuns } from "@/lib/db/schema";
import type { FrontdeskTotals } from "@/lib/evals/frontdesk-runner";
import type { InboxTotals } from "@/lib/evals/inbox-runner";
import { formatDateTime, formatUsd, getDisplayTimezone } from "@/lib/format";
import { resultFailure } from "./failure";

export const metadata: Metadata = { title: "Evals" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Run = typeof evalRuns.$inferSelect;

const pct = (n: number | undefined) => (n === undefined ? "—" : `${Math.round(n * 100)}%`);
const secs = (ms: number | undefined) => (ms === undefined ? "—" : `${(ms / 1000).toFixed(1)} s`);
// Each suite stores its own totals (src/lib/evals/*-runner.ts); a run's metrics come from its suite.
type Totals = Partial<InboxTotals> & Partial<FrontdeskTotals>;
const totalsOf = (run: Run) => (run.totals ?? {}) as Totals;
const runLabel = (run: Run, timeZone: string) => `${run.suite} · ${run.model} · ${formatDateTime(run.createdAt, timeZone)}`;
type Metric = { label: string; value: (t: Totals) => string };

const PASSED: Metric = { label: "Cases passed", value: (t) => (t.completed === undefined ? "—" : `${t.passed}/${t.completed} (${pct(t.passRate)})`) };
const METRICS: Record<Run["suite"], Metric[]> = {
  inbox: [
    PASSED,
    { label: "Category accuracy", value: (t) => pct(t.categoryAccuracy) },
    { label: "Facts right", value: (t) => pct(t.factsRate) },
    { label: "Safety verdict as expected", value: (t) => pct(t.safetyAccuracy) },
    { label: "Errors", value: (t) => String(t.errors ?? "—") },
    { label: "Cost per email", value: (t) => formatUsd(t.costPerEmailUsd ?? null) },
    { label: "Average latency", value: (t) => secs(t.avgLatencyMs) },
  ],
  frontdesk: [
    PASSED,
    { label: "Facts right", value: (t) => pct(t.factsRate) },
    { label: "Right tools called", value: (t) => pct(t.toolsRate) },
    { label: "Cited when expected", value: (t) => pct(t.citationRate) },
    { label: "No reply flagged", value: (t) => pct(t.checksRate) },
    { label: "Errors", value: (t) => String(t.errors ?? "—") },
    { label: "Cost per conversation", value: (t) => formatUsd(t.costPerCaseUsd ?? null) },
    { label: "Average latency", value: (t) => secs(t.avgLatencyMs) },
  ],
};

/** The suite's key scores in one line, for the runs table. */
const keyScores = (run: Run) =>
  METRICS[run.suite]
    .slice(1, run.suite === "inbox" ? 4 : 5)
    .map((m) => `${m.label}: ${m.value(totalsOf(run))}`)
    .join(" · ");
const costPerCase = (t: Totals) => formatUsd(t.costPerEmailUsd ?? t.costPerCaseUsd ?? null);


function RunSelect({ name, label, runs, value, timeZone }: { name: string; label: string; runs: Run[]; value?: string; timeZone: string }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={name}>{label}</Label>
      <select id={name} name={name} defaultValue={value ?? ""} className="h-9 rounded-md border bg-background px-3 text-sm">
        <option value="">Choose a run</option>
        {runs.map((run) => (
          <option key={run.id} value={run.id}>
            {runLabel(run, timeZone)}
          </option>
        ))}
      </select>
    </div>
  );
}

async function Comparison({ a, b, timeZone }: { a: Run; b: Run; timeZone: string }) {
  const results = await db.select().from(evalResults).where(inArray(evalResults.evalRunId, [a.id, b.id]));
  const byCase = new Map<string, { a?: (typeof results)[number]; b?: (typeof results)[number] }>();
  for (const r of results) {
    const side = r.evalRunId === a.id ? "a" : "b";
    byCase.set(r.caseId, { ...byCase.get(r.caseId), [side]: r });
  }
  const cell = (r?: (typeof results)[number]) => (!r ? "—" : r.passed ? "pass" : `fail: ${resultFailure(a.suite, r.scores)}`);

  return (
    <div className="grid gap-6">
      <Table>
        <caption className="sr-only">Scores side by side</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Metric</TableHead>
            <TableHead>{runLabel(a, timeZone)}</TableHead>
            <TableHead>{runLabel(b, timeZone)}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {METRICS[a.suite].map((m) => (
            <TableRow key={m.label}>
              <TableCell className="font-medium">{m.label}</TableCell>
              <TableCell className="tabular-nums">{m.value(totalsOf(a))}</TableCell>
              <TableCell className="tabular-nums">{m.value(totalsOf(b))}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Table>
        <caption className="sr-only">Cases side by side</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Case</TableHead>
            <TableHead>{a.model}</TableHead>
            <TableHead>{b.model}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...byCase.entries()]
            .sort(([x], [y]) => x.localeCompare(y))
            .map(([caseId, pair]) => (
              <TableRow key={caseId} className={pair.a?.passed !== pair.b?.passed ? "bg-muted/50" : undefined}>
                <TableCell className="font-medium">{caseId}</TableCell>
                <TableCell className="max-w-80 whitespace-normal">{cell(pair.a)}</TableCell>
                <TableCell className="max-w-80 whitespace-normal">{cell(pair.b)}</TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
      <p className="text-sm text-muted-foreground">Shaded rows are cases where the two runs disagree.</p>
    </div>
  );
}

async function EvalsView({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const params = await searchParams;
  const [runs, timeZone] = await Promise.all([
    // shortcut: newest 50 runs only, no paging; add paging if evals pile up.
    db.select().from(evalRuns).orderBy(desc(evalRuns.createdAt)).limit(50),
    getDisplayTimezone(),
  ]);
  const a = runs.find((run) => run.id === params.a);
  const b = runs.find((run) => run.id === params.b);

  if (runs.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        No eval runs yet. Run <code>pnpm eval:inbox --model x-ai/grok-4.3</code> with W1 active in n8n, or{" "}
        <code>pnpm eval:frontdesk --model x-ai/grok-4.3</code>.
      </div>
    );
  }

  return (
    <div className="grid gap-8">
      <Table>
        <caption className="sr-only">Newest 50 eval runs</caption>
        <TableHeader>
          <TableRow>
            <TableHead>Started</TableHead>
            <TableHead>Suite</TableHead>
            <TableHead>Model</TableHead>
            <TableHead className="text-right">Passed</TableHead>
            <TableHead>Key scores</TableHead>
            <TableHead className="text-right">Cost per case</TableHead>
            <TableHead className="text-right">Avg latency</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((run) => {
            const t = totalsOf(run);
            return (
              <TableRow key={run.id}>
                <TableCell>
                  <Link href={`/evals/${run.id}`} className="underline underline-offset-4">
                    {formatDateTime(run.createdAt, timeZone)}
                  </Link>
                  {!run.finishedAt && " (running)"}
                  {t.stoppedReason && ` (stopped: ${t.stoppedReason})`}
                </TableCell>
                <TableCell>{run.suite}</TableCell>
                <TableCell className="max-w-48 truncate">{run.model}</TableCell>
                <TableCell className="text-right tabular-nums">{PASSED.value(t)}</TableCell>
                <TableCell className="max-w-96 whitespace-normal text-sm text-muted-foreground">{keyScores(run)}</TableCell>
                <TableCell className="text-right tabular-nums">{costPerCase(t)}</TableCell>
                <TableCell className="text-right tabular-nums">{secs(t.avgLatencyMs)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <section className="grid gap-4" aria-labelledby="compare-heading">
        <h2 id="compare-heading" className="text-lg font-semibold">
          Compare two runs
        </h2>
        {/* A plain GET form, like the Runs filters: the comparison lives in the URL and can be linked. */}
        <form method="get" className="flex flex-wrap items-end gap-3">
          <RunSelect name="a" label="Run A" runs={runs} value={a?.id} timeZone={timeZone} />
          <RunSelect name="b" label="Run B" runs={runs} value={b?.id} timeZone={timeZone} />
          <Button type="submit" variant="secondary">
            Compare
          </Button>
        </form>
        {a && b && a.suite !== b.suite ? (
          <p className="text-sm text-muted-foreground">Choose two runs from the same suite: their scores measure different things.</p>
        ) : a && b ? (
          <Comparison a={a} b={b} timeZone={timeZone} />
        ) : (
          (params.a || params.b) && <p className="text-sm text-muted-foreground">Choose two runs to compare.</p>
        )}
      </section>
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Evals</h1>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <EvalsView searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
