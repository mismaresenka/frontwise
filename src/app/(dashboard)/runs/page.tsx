import { and, desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/db/client";
import { runKind, runs, runStatus } from "@/lib/db/schema";
import { formatDateTime, formatNumber, formatUsd, getDisplayTimezone } from "@/lib/format";
import { RunStatusBadge } from "./run-status-badge";

export const metadata: Metadata = { title: "Runs" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const pick = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.includes(value as T) ? (value as T) : undefined;

const selectClass =
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none";

async function RunsView({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const kind = pick(runKind.enumValues, params.kind);
  const status = pick(runStatus.enumValues, params.status);

  const [rows, timeZone] = await Promise.all([
    db
      .select()
      .from(runs)
      .where(and(kind && eq(runs.kind, kind), status && eq(runs.status, status)))
      .orderBy(desc(runs.createdAt))
      // shortcut: newest 50 only, no paging; add cursor paging once runs pile up (Phase 5 evals).
      .limit(50),
    getDisplayTimezone(),
  ]);

  return (
    <div className="grid gap-4">
      {/* A plain GET form: filters live in the URL, so they work without JS and can be linked. */}
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <label htmlFor="kind" className="text-sm font-medium">
            Kind
          </label>
          <select id="kind" name="kind" defaultValue={kind ?? ""} className={selectClass}>
            <option value="">All kinds</option>
            {runKind.enumValues.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor="status" className="text-sm font-medium">
            Status
          </label>
          <select id="status" name="status" defaultValue={status ?? ""} className={selectClass}>
            <option value="">All statuses</option>
            {runStatus.enumValues.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
        {(kind || status) && (
          <Link href="/runs" className="text-sm underline underline-offset-4">
            Clear filters
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          {kind || status ? "No runs match these filters." : "No runs yet. Every agent and job run will be logged here."}
        </div>
      ) : (
        <Table>
          <caption className="sr-only">Newest 50 runs</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Model</TableHead>
              <TableHead className="text-right">Tokens in / out</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="text-right">Latency</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((run) => (
              <TableRow key={run.id}>
                <TableCell>
                  <Link href={`/runs/${run.id}`} className="underline underline-offset-4">
                    {formatDateTime(run.createdAt, timeZone)}
                  </Link>
                </TableCell>
                <TableCell>{run.kind}</TableCell>
                <TableCell>
                  <RunStatusBadge status={run.status} />
                </TableCell>
                <TableCell>{run.source}</TableCell>
                <TableCell className="max-w-48 truncate">{run.model ?? "—"}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatNumber(run.tokensIn)} / {formatNumber(run.tokensOut)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatUsd(run.costUsd)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {run.latencyMs === null ? "—" : `${formatNumber(run.latencyMs)} ms`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <RunsView searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
