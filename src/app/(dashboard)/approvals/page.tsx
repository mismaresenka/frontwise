import { and, asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { db } from "@/lib/db/client";
import { drafts, inboundEmails } from "@/lib/db/schema";
import { formatDateTime, getDisplayTimezone } from "@/lib/format";
import { notEvalEmail } from "@/lib/evals/marker";
import { sentTodayCount } from "@/lib/inbox/approve";
import { getSettings } from "@/lib/settings";
import { DecisionForm } from "./decision-form";

export const metadata: Metadata = { title: "Approvals" };

async function PendingDrafts() {
  await connection();
  const [rows, timeZone, settings, sentToday] = await Promise.all([
    db
      .select({ draft: drafts, email: inboundEmails })
      .from(drafts)
      .innerJoin(inboundEmails, eq(inboundEmails.id, drafts.emailId))
      .where(and(eq(drafts.status, "awaiting_approval"), notEvalEmail()))
      .orderBy(asc(drafts.createdAt)),
    getDisplayTimezone(),
    getSettings(),
    sentTodayCount(),
  ]);

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Sent today: {sentToday} of {settings.dailySendLimit}.
        {settings.assistantPaused && " The assistant is paused, so approving is blocked until you resume it in Settings."}
      </p>
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          Nothing to approve. Drafts that pass the safety check will wait here (and on Telegram from Phase 4).
        </div>
      ) : (
        rows.map(({ draft, email }) => (
          <article key={draft.id} className="grid gap-3 rounded-lg border p-4" aria-label={`Reply to ${email.subject}`}>
            <div className="grid gap-1">
              <h2 className="font-medium">
                <Link href={`/inbox/${email.id}`} className="underline underline-offset-4">
                  {email.subject || "(no subject)"}
                </Link>
              </h2>
              <p className="text-sm text-muted-foreground">
                {email.fromName ?? email.fromEmail} · {email.category ?? "uncategorized"} · received{" "}
                {formatDateTime(email.receivedAt, timeZone)} · draft v{draft.version}
              </p>
              {email.summary && <p className="text-sm">{email.summary}</p>}
            </div>
            <pre className="rounded-md bg-muted p-3 text-sm whitespace-pre-wrap">{draft.bodyText}</pre>
            <DecisionForm draftId={draft.id} subject={email.subject} />
          </article>
        ))
      )}
    </div>
  );
}

export default function Page() {
  return (
    <section className="grid max-w-3xl gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Approvals</h1>
      <Suspense fallback={<Skeleton className="h-64" />}>
        <PendingDrafts />
      </Suspense>
    </section>
  );
}
