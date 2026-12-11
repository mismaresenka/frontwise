import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { Skeleton } from "@/components/ui/skeleton";
import { db } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { formatDateTime, formatNumber, formatUsd, getDisplayTimezone } from "@/lib/format";
import { RunStatusBadge } from "../run-status-badge";
import { RetryButton } from "./retry-button";

export const metadata: Metadata = { title: "Run" };

type Params = Promise<{ id: string }>;

async function RunDetail({ params }: { params: Params }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [[run], timeZone] = await Promise.all([db.select().from(runs).where(eq(runs.id, id)), getDisplayTimezone()]);
  if (!run) notFound();

  const rows: [string, React.ReactNode][] = [
    ["Status", <RunStatusBadge key="s" status={run.status} />],
    ["Kind", run.kind],
    ["Source", run.source],
    ["n8n execution", run.externalId ?? "—"],
    ["Email", run.emailId ?? "—"],
    ["Started", formatDateTime(run.createdAt, timeZone)],
    ["Last update", formatDateTime(run.updatedAt, timeZone)],
    ["Model", run.model ?? "—"],
    ["Tokens in / out", `${formatNumber(run.tokensIn)} / ${formatNumber(run.tokensOut)}`],
    ["Cost", formatUsd(run.costUsd)],
    ["Latency", run.latencyMs === null ? "—" : `${formatNumber(run.latencyMs)} ms`],
  ];

  return (
    <div className="grid gap-6">
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        ))}
      </dl>

      {run.error && (
        <div className="grid gap-2">
          <h2 className="text-lg font-semibold">Error</h2>
          <pre className="overflow-x-auto rounded-lg border bg-muted p-4 text-sm whitespace-pre-wrap">{run.error}</pre>
        </div>
      )}

      <div className="grid gap-2">
        <h2 className="text-lg font-semibold">Payload</h2>
        <pre className="overflow-x-auto rounded-lg border bg-muted p-4 text-sm">
          {run.payload ? JSON.stringify(run.payload, null, 2) : "No payload."}
        </pre>
      </div>

      {run.status === "failed" && <RetryButton runId={run.id} />}
    </div>
  );
}

export default function Page({ params }: { params: Params }) {
  return (
    <section className="grid gap-6">
      <div className="grid gap-1">
        <Link href="/runs" className="text-sm underline underline-offset-4">
          ← All runs
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Run</h1>
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <RunDetail params={params} />
      </Suspense>
    </section>
  );
}
