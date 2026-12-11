import { asc, desc, eq, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { CheckDraftResponse } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { documentChunks, documents, drafts, inboundEmails, runs } from "@/lib/db/schema";
import { formatDateTime, formatUsd, getDisplayTimezone } from "@/lib/format";
import { DecisionForm } from "../../approvals/decision-form";
import { RunStatusBadge } from "../../runs/run-status-badge";

export const metadata: Metadata = { title: "Email" };

type Params = Promise<{ id: string }>;
type CheckResult = Pick<CheckDraftResponse, "verdict" | "checks" | "review">;

function SafetyResults({ result }: { result: CheckResult }) {
  return (
    <div className="grid gap-2">
      <h4 className="text-sm font-medium">
        Safety check: {result.verdict === "pass" ? "passed" : "failed (held for the owner)"}
      </h4>
      <ul className="grid gap-1 text-sm">
        {result.checks.map((c) => (
          <li key={c.rule}>
            <span className={c.passed ? "text-muted-foreground" : "font-medium text-destructive"}>
              {c.passed ? "✓ Passed" : "✗ Failed"}: {c.rule.replaceAll("_", " ")}
            </span>
            {c.reasons.length > 0 && (
              <ul className="ml-5 list-disc">
                {c.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
        <li>
          <span className={result.review.verdict === "fail" ? "font-medium text-destructive" : "text-muted-foreground"}>
            {result.review.verdict === "pass" ? "✓ Passed" : result.review.verdict === "skipped" ? "– Skipped" : "✗ Failed"}: model
            review{result.review.model ? ` (${result.review.model})` : ""}
            {result.review.verdict === "skipped" && " because a rule already failed"}
          </span>
          {(result.review.error || result.review.issues.length > 0) && (
            <ul className="ml-5 list-disc">
              {result.review.error && <li>{result.review.error}</li>}
              {result.review.issues.map((i) => (
                <li key={`${i.type}-${i.quote}`}>
                  {i.type.replaceAll("_", " ")}: “{i.quote}”, {i.reason}
                </li>
              ))}
            </ul>
          )}
        </li>
      </ul>
    </div>
  );
}

async function EmailDetail({ params }: { params: Params }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [[email], versions, emailRuns, timeZone] = await Promise.all([
    db.select().from(inboundEmails).where(eq(inboundEmails.id, id)),
    db.select().from(drafts).where(eq(drafts.emailId, id)).orderBy(desc(drafts.version)),
    db.select().from(runs).where(eq(runs.emailId, id)).orderBy(asc(runs.createdAt)),
    getDisplayTimezone(),
  ]);
  if (!email) notFound();

  const chunkIds = [...new Set(versions.flatMap((d) => d.citations.map((c) => c.chunkId)))];
  const chunks = chunkIds.length
    ? await db
        .select({ id: documentChunks.id, heading: documentChunks.headingPath, title: documents.title })
        .from(documentChunks)
        .innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(inArray(documentChunks.id, chunkIds))
    : [];
  const source = (chunkId: string) => {
    const c = chunks.find((x) => x.id === chunkId);
    return c ? `${c.title}${c.heading ? ` › ${c.heading}` : ""}` : "deleted document";
  };

  return (
    <div className="grid gap-8">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{email.subject || "(no subject)"}</h1>
          <StatusBadge status={email.status} />
          {email.category && <Badge variant="outline">{email.category}</Badge>}
          {email.urgency === "high" && <Badge variant="destructive">high urgency</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          From {email.fromName ? `${email.fromName} <${email.fromEmail}>` : email.fromEmail}
          {email.replyTo && `, reply to ${email.replyTo}`} · {formatDateTime(email.receivedAt, timeZone)} · {email.source}
        </p>
        {email.summary && <p className="text-sm">Summary: {email.summary}</p>}
        <pre className="rounded-lg border bg-muted p-4 text-sm whitespace-pre-wrap">{email.bodyText || "(empty)"}</pre>
      </div>

      <section aria-labelledby="drafts-heading" className="grid gap-4">
        <h2 id="drafts-heading" className="text-lg font-semibold">
          Drafts
        </h2>
        {versions.length === 0 && <p className="text-sm text-muted-foreground">No drafts yet.</p>}
        {versions.map((draft) => (
          <article key={draft.id} className="grid gap-3 rounded-lg border p-4" aria-label={`Draft version ${draft.version}`}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <h3 className="font-medium">Version {draft.version}</h3>
              <StatusBadge status={draft.status} />
              <span className="text-muted-foreground">
                {draft.model ?? "unknown model"} · {formatDateTime(draft.createdAt, timeZone)}
              </span>
            </div>
            {draft.revisionInstructions && <p className="text-sm">Owner asked: “{draft.revisionInstructions}”</p>}
            <pre className="rounded-md bg-muted p-3 text-sm whitespace-pre-wrap">{draft.bodyText}</pre>
            {draft.citations.length > 0 && (
              <div className="grid gap-1">
                <h4 className="text-sm font-medium">Citations</h4>
                <ul className="grid gap-1 text-sm">
                  {draft.citations.map((c) => (
                    <li key={`${c.chunkId}-${c.quote}`}>
                      “{c.quote}” <span className="text-muted-foreground">from {source(c.chunkId)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {draft.checkResult && <SafetyResults result={draft.checkResult as CheckResult} />}
            {draft.status === "awaiting_approval" && <DecisionForm draftId={draft.id} subject={email.subject} />}
          </article>
        ))}
      </section>

      <section aria-labelledby="runs-heading" className="grid gap-3">
        <h2 id="runs-heading" className="text-lg font-semibold">
          Timeline
        </h2>
        {emailRuns.length === 0 ? (
          <p className="text-sm text-muted-foreground">No runs recorded for this email.</p>
        ) : (
          <ol className="grid gap-2 text-sm">
            {emailRuns.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{formatDateTime(run.createdAt, timeZone)}</span>
                <Link href={`/runs/${run.id}`} className="underline underline-offset-4">
                  {run.kind.replaceAll("_", " ")}
                </Link>
                <RunStatusBadge status={run.status} />
                {run.model && <span className="text-muted-foreground">{run.model}</span>}
                {run.costUsd !== null && <span className="text-muted-foreground">{formatUsd(run.costUsd)}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

export default function Page({ params }: { params: Params }) {
  return (
    <section className="grid gap-6">
      <Link href="/inbox" className="text-sm underline underline-offset-4">
        ← Inbox
      </Link>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <EmailDetail params={params} />
      </Suspense>
    </section>
  );
}
