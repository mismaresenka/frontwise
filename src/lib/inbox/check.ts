import { and, desc, eq, inArray, isNotNull, max, sql } from "drizzle-orm";
import type { z } from "zod";
import type { checkDraftRequest, CheckDraftResponse } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { businesses, documentChunks, drafts, inboundEmails, runs } from "@/lib/db/schema";
import { reviewDraft } from "@/lib/safety/review";
import { runRules } from "@/lib/safety/rules";

type Request = z.infer<typeof checkDraftRequest> & { model: string };

/**
 * The model that most recently answered for this email through the AI proxy (the drafting or revising
 * model, fallback included), or null if the proxy never answered for it.
 */
export async function draftingModelFor(emailId: string): Promise<string | null> {
  const [run] = await db
    .select({ model: runs.model })
    .from(runs)
    .where(
      and(
        eq(runs.emailId, emailId),
        inArray(runs.kind, ["inbox_agent", "revise"]),
        eq(runs.status, "succeeded"),
        isNotNull(runs.model),
        sql`${runs.payload}->>'proxy' = 'true'`,
      ),
    )
    .orderBy(desc(runs.createdAt))
    .limit(1);
  return run?.model ?? null;
}

/** Statuses a newer draft version replaces. */
const REPLACEABLE = ["pending_check", "held", "awaiting_approval"] as const;

/**
 * Runs every safety rule, then (only if they all pass) the model review, and records the result as a new
 * draft version: awaiting_approval if everything passed, otherwise held (BUILD_PLAN §8).
 * Returns null when the email doesn't exist.
 */
export async function checkAndRecordDraft(req: Request): Promise<CheckDraftResponse | null> {
  const [row] = await db
    .select({ email: inboundEmails, business: businesses })
    .from(inboundEmails)
    .innerJoin(businesses, eq(businesses.id, inboundEmails.businessId))
    .where(eq(inboundEmails.id, req.emailId));
  if (!row) return null;
  const { email, business } = row;

  // Only chunks of this business count as cited sources.
  const chunkIds = [...new Set(req.citations.map((c) => c.chunkId))];
  const chunks = chunkIds.length
    ? await db
        .select({ id: documentChunks.id, content: documentChunks.content })
        .from(documentChunks)
        .where(and(inArray(documentChunks.id, chunkIds), eq(documentChunks.businessId, business.id)))
    : [];

  const checks = runRules({
    email: {
      fromEmail: email.fromEmail,
      replyTo: email.replyTo,
      subject: email.subject,
      bodyText: email.bodyText,
      category: email.category,
    },
    draft: { body: req.body, to: req.to, cc: req.cc, bcc: req.bcc, attachments: req.attachments },
    citedChunks: chunks.map((c) => c.content),
    business: {
      name: business.name,
      emailSignature: business.emailSignature,
      bannedPhrases: business.settings.bannedPhrases,
      allowedLinkDomains: business.settings.allowedLinkDomains,
    },
  });
  const unknown = chunkIds.filter((id) => !chunks.some((c) => c.id === id));
  if (unknown.length) {
    const grounded = checks.find((c) => c.rule === "grounded_facts")!;
    grounded.reasons.push(`Cites ${unknown.length} chunk(s) that don't exist for this business.`);
    grounded.passed = false;
  }

  const rulesPassed = checks.every((c) => c.passed);
  // The review costs money and can't turn a failed rule into a pass, so it only runs when every rule passed.
  const review = rulesPassed
    ? await reviewDraft({
        businessName: business.name,
        emailId: email.id,
        email,
        draftBody: req.body,
        draftModel: req.model,
        citedChunks: chunks,
      })
    : { verdict: "skipped" as const, issues: [] };
  const verdict = rulesPassed && review.verdict === "pass" ? "pass" : "fail";
  const checkResult = { verdict, checks, review, checkedAt: new Date().toISOString() };

  const draft = await db.transaction(async (tx) => {
    // Lock the email so two checks can't pick the same version number.
    await tx.select({ id: inboundEmails.id }).from(inboundEmails).where(eq(inboundEmails.id, email.id)).for("update");
    const [{ latest } = { latest: 0 }] = await tx
      .select({ latest: max(drafts.version) })
      .from(drafts)
      .where(eq(drafts.emailId, email.id));
    await tx
      .update(drafts)
      .set({ status: "superseded" })
      .where(and(eq(drafts.emailId, email.id), inArray(drafts.status, [...REPLACEABLE])));
    const [inserted] = await tx
      .insert(drafts)
      .values({
        emailId: email.id,
        version: (latest ?? 0) + 1,
        bodyText: req.body,
        citations: req.citations,
        model: req.model,
        promptVersion: req.promptVersion,
        revisionInstructions: req.revisionInstructions,
        status: verdict === "pass" ? "awaiting_approval" : "held",
        checkResult,
      })
      .returning();
    // A passing draft waits for /approvals to mark the email awaiting_approval.
    await tx
      .update(inboundEmails)
      .set({ status: verdict === "pass" ? "drafting" : "held" })
      .where(eq(inboundEmails.id, email.id));
    return inserted!;
  });

  return { draftId: draft.id, version: draft.version, verdict, checks, review };
}
