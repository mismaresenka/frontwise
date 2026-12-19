import { and, desc, eq, gte, sql as dsql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { db } from "@/lib/db/client";
import { calendarEvents, conversations, runs } from "@/lib/db/schema";
import { formatDateTime, formatUsd, getDisplayTimezone } from "@/lib/format";
import { assistantStatus } from "@/lib/inbox/status";

export const metadata: Metadata = { title: "Overview" };

function Stat({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = (
    <Card className="h-full">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      {hint && <CardContent className="text-sm text-muted-foreground">{hint}</CardContent>}
    </Card>
  );
  return href ? (
    <Link href={href} className="rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2">
      {body}
    </Link>
  ) : (
    body
  );
}

async function Today() {
  await connection();
  const [status, timeZone] = await Promise.all([assistantStatus(), getDisplayTimezone()]);
  const startOfDay = dsql`(date_trunc('day', now() at time zone ${timeZone}) at time zone ${timeZone})`;
  // Front desk chats today (evals left out): chats started, trials booked, and handoffs waiting for the owner.
  const [frontDesk] = await db
    .select({
      chats: dsql<number>`count(*) filter (where ${conversations.createdAt} >= ${startOfDay})`.mapWith(Number),
      handoffs: dsql<number>`count(*) filter (where ${conversations.status} = 'handoff' and ${conversations.updatedAt} >= ${startOfDay})`.mapWith(Number),
      bookings: dsql<number>`(select count(*) from ${calendarEvents} e join ${conversations} c on c.id = e.conversation_id
        where c.source = 'web' and e.created_at >= ${startOfDay})`.mapWith(Number),
    })
    .from(conversations)
    .where(eq(conversations.source, "web"));
  const failures = await db
    .select({ id: runs.id, kind: runs.kind, error: runs.error, createdAt: runs.createdAt })
    .from(runs)
    .where(and(gte(runs.createdAt, startOfDay), eq(runs.status, "failed")))
    .orderBy(desc(runs.createdAt))
    .limit(5);

  return (
    <div className="grid gap-8">
      {status.paused && (
        <p role="status" className="rounded-lg border border-destructive/40 p-4 text-sm">
          The assistant is paused: emails are saved but nothing is drafted or sent.{" "}
          <Link href="/settings" className="underline underline-offset-4">
            Resume it in Settings
          </Link>
          .
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Emails today" value={String(status.receivedToday)} href="/inbox" />
        <Stat label="Awaiting approval" value={String(status.awaitingApproval)} href="/approvals" />
        <Stat label="Sent today" value={`${status.sentToday} of ${status.dailySendLimit}`} hint="Daily send limit" />
        <Stat label="Held for you" value={String(status.held)} hint="Drafts that failed a safety check, plus complaints, refunds and invoices" href="/inbox?status=held" />
        <Stat label="Failed runs today" value={String(status.failedRunsToday)} href="/runs?status=failed" />
        <Stat label="AI spend today" value={formatUsd(status.spendTodayUsd)} hint={`Cap ${formatUsd(status.dailySpendCapUsd)}, evals included`} />
      </div>

      <section className="grid gap-3" aria-labelledby="front-desk-heading">
        <h2 id="front-desk-heading" className="text-lg font-semibold">
          Front desk today
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="Chats" value={String(frontDesk?.chats ?? 0)} href="/conversations" />
          <Stat label="Trials booked" value={String(frontDesk?.bookings ?? 0)} href="/conversations" />
          <Stat label="Handoffs" value={String(frontDesk?.handoffs ?? 0)} hint="Visitors waiting for an email from you" href="/conversations" />
        </div>
      </section>

      <section className="grid gap-3" aria-labelledby="failures-heading">
        <h2 id="failures-heading" className="text-lg font-semibold">
          Latest failures today
        </h2>
        {failures.length === 0 ? (
          <p className="text-sm text-muted-foreground">No failed runs today.</p>
        ) : (
          <ul className="grid gap-2">
            {failures.map((run) => (
              <li key={run.id} className="rounded-lg border p-3 text-sm">
                <Link href={`/runs/${run.id}`} className="font-medium underline underline-offset-4">
                  {run.kind} · {formatDateTime(run.createdAt, timeZone)}
                </Link>
                <p className="mt-1 line-clamp-2 text-muted-foreground">{run.error ?? "No error text"}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <section className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <Today />
      </Suspense>
    </section>
  );
}
