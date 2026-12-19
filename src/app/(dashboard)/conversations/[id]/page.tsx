import { and, asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentBusiness } from "@/lib/business";
import { db } from "@/lib/db/client";
import { calendarEvents, conversations, messages, runs } from "@/lib/db/schema";
import { formatDateTime, formatUsd, getDisplayTimezone } from "@/lib/format";
import { STATUS_VARIANT } from "../status";

export const metadata: Metadata = { title: "Conversation" };

type Params = Promise<{ id: string }>;
type Message = typeof messages.$inferSelect;

function CheckResult({ result }: { result: NonNullable<Message["checkResult"]> }) {
  if (result.passed) return <p className="text-xs text-muted-foreground">✓ Checks passed: grounded facts, links, banned phrases</p>;
  return (
    <div className="text-sm">
      <p className="font-medium text-destructive">✗ Flagged after it was shown</p>
      <ul className="ml-5 list-disc">
        {result.rules
          .filter((r) => !r.passed)
          .flatMap((r) => r.reasons.map((reason) => <li key={`${r.rule}-${reason}`}>{reason}</li>))}
      </ul>
    </div>
  );
}

async function ConversationView({ params }: { params: Params }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const business = await getCurrentBusiness();
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id.data), eq(conversations.businessId, business.id)));
  if (!conversation) notFound();

  const [transcript, bookings, timeZone] = await Promise.all([
    db
      .select({ message: messages, costUsd: runs.costUsd, runStatus: runs.status })
      .from(messages)
      .leftJoin(runs, eq(runs.id, messages.runId))
      .where(eq(messages.conversationId, conversation.id))
      .orderBy(asc(messages.createdAt)),
    db.select().from(calendarEvents).where(eq(calendarEvents.conversationId, conversation.id)).orderBy(asc(calendarEvents.startsAt)),
    getDisplayTimezone(),
  ]);

  return (
    <div className="grid gap-6">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Started</dt>
        <dd>{formatDateTime(conversation.createdAt, timeZone)}</dd>
        <dt className="text-muted-foreground">Status</dt>
        <dd>
          <Badge variant={STATUS_VARIANT[conversation.status]}>{conversation.status}</Badge>
          {conversation.source === "eval" && <span className="ml-2 text-muted-foreground">(eval)</span>}
        </dd>
        <dt className="text-muted-foreground">Visitor</dt>
        <dd>{[conversation.visitorName, conversation.visitorEmail && `<${conversation.visitorEmail}>`].filter(Boolean).join(" ") || "Anonymous"}</dd>
        {conversation.interest && (
          <>
            <dt className="text-muted-foreground">Interested in</dt>
            <dd>{conversation.interest}</dd>
          </>
        )}
      </dl>

      <section aria-labelledby="bookings-heading" className="grid gap-2">
        <h2 id="bookings-heading" className="text-lg font-semibold">
          Trial bookings
        </h2>
        {bookings.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <ul className="grid gap-1 text-sm">
            {bookings.map((b) => (
              <li key={b.id}>
                {formatDateTime(b.startsAt, timeZone)}: {b.attendeeName} &lt;{b.attendeeEmail}&gt;
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="transcript-heading" className="grid gap-3">
        <h2 id="transcript-heading" className="text-lg font-semibold">
          Transcript
        </h2>
        <ol className="grid gap-3">
          {transcript.map(({ message: m, costUsd, runStatus }) => (
            <li key={m.id} className={m.role === "user" ? "rounded-lg border p-3" : "rounded-lg bg-muted p-3"}>
              <p className="mb-1 text-xs text-muted-foreground">
                {m.role === "user" ? "Visitor" : `Front desk (${m.model ?? "unknown model"})`} · {formatDateTime(m.createdAt, timeZone)}
                {m.role === "assistant" && costUsd !== null && ` · ${formatUsd(costUsd)}`}
                {m.runId && (
                  <>
                    {" · "}
                    <Link href={`/runs/${m.runId}`} className="underline underline-offset-4">
                      run{runStatus === "failed" ? " (failed)" : ""}
                    </Link>
                  </>
                )}
              </p>
              <p className="whitespace-pre-wrap">{m.content || <em>(no text)</em>}</p>
              {m.citations.length > 0 && (
                <ul className="mt-2 grid gap-1 text-xs text-muted-foreground">
                  {m.citations.map((c) => (
                    <li key={c.ref}>
                      [{c.ref}] {c.documentTitle}: “{c.quote}”
                    </li>
                  ))}
                </ul>
              )}
              {m.toolCalls.length > 0 && (
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer">Tool calls ({m.toolCalls.map((t) => t.toolName).join(", ")})</summary>
                  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap">{JSON.stringify(m.toolCalls, null, 2)}</pre>
                </details>
              )}
              {m.checkResult && (
                <div className="mt-2">
                  <CheckResult result={m.checkResult} />
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function Page({ params }: { params: Params }) {
  return (
    <section className="grid gap-6">
      <div>
        <Link href="/conversations" className="text-sm underline underline-offset-4">
          ← Conversations
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Conversation</h1>
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <ConversationView params={params} />
      </Suspense>
    </section>
  );
}
