// Phase 3 acceptance: imitates n8n's W1 (register → classify → check → save Gmail draft → request approval)
// and W2 (send → record) through the real route handlers. OpenRouter is faked with msw: the real review code
// runs, nothing paid is called.
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, sql } from "@/lib/db/client";
import { documentChunks, documents, drafts, inboundEmails, runs, sentMessages, tasks } from "@/lib/db/schema";
import { approveDraft, rejectDraft } from "@/lib/inbox/approve";
import { assistantStatus } from "@/lib/inbox/status";
import { syncPrompt } from "@/lib/prompts";
import { stopQueue } from "@/lib/queue";
import { updateSettings } from "@/lib/settings";
import { internalRequest, resetDb } from "@/test/db";
import { voltlineFitness } from "../../../../seed/businesses/voltline-fitness";
import { GET as pendingApprovals } from "./approvals/pending/route";
import { POST as requestApproval } from "./approvals/route";
import { POST as recordDraft } from "./drafts/route";
import { PATCH as classify } from "./emails/[id]/route";
import { POST as registerEmail } from "./emails/route";
import { PATCH as updateFollowUp } from "./follow-ups/[id]/route";
import { GET as dueFollowUps } from "./follow-ups/due/route";
import { POST as recordSent } from "./sent/route";
import { GET as getSettings } from "./settings/route";
import { POST as mirrorTask } from "./tasks/route";
import { POST as checkDraft } from "./tools/check-draft/route";

// ── Fake OpenRouter: the reviewer's answer is set per test ──
let review: object | "error" = { verdict: "pass", issues: [] };
const reviewedWith: string[] = [];
const server = setupServer(
  http.post("http://openrouter.test/api/v1/chat/completions", async ({ request }) => {
    const { model } = (await request.json()) as { model: string };
    reviewedWith.push(model);
    if (review === "error") return HttpResponse.json({ error: { message: "upstream down", code: 500 } }, { status: 500 });
    return HttpResponse.json({
      id: "gen-1",
      object: "chat.completion",
      created: 0,
      model,
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(review) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940, cost: 0.0003 },
    });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await stopQueue();
  await sql.end();
});

const params = (p: Record<string, string> = {}) => ({ params: Promise.resolve(p) });
const call = async (handler: (r: Request, c: ReturnType<typeof params>) => Promise<Response>, path: string, body?: unknown, p = {}, method?: string) => {
  const res = await handler(internalRequest(path, { body, method }), params(p));
  return { status: res.status, body: await res.json() };
};

const SIGNATURE = voltlineFitness.emailSignature;
let chunkId: string;

beforeEach(async () => {
  review = { verdict: "pass", issues: [] };
  reviewedWith.length = 0;
  const { businessId } = await resetDb();
  const promptPath = new URL("../../../lib/ai/prompts/safety-review.md", import.meta.url);
  await syncPrompt(db, "safety-review", readFileSync(promptPath, "utf8"));
  const [doc] = await db
    .insert(documents)
    .values({ businessId, title: "Class timetable", sourceType: "md", filePath: "x.md", status: "indexed" })
    .returning();
  const [chunk] = await db
    .insert(documentChunks)
    .values({ documentId: doc!.id, businessId, chunkIndex: 0, content: "Saturday\n\n- 8am Trial class\n- 10am Trial class", headingPath: "Saturday", tokenCount: 12 })
    .returning();
  chunkId = chunk!.id;
});

/** W1 up to classification; returns the email id. */
async function receive(category = "booking", extra: Record<string, unknown> = {}) {
  const reg = await call(registerEmail, "/api/internal/emails", {
    businessSlug: "voltline-fitness",
    gmailMessageId: `msg-${crypto.randomUUID()}`,
    gmailThreadId: "thread-1",
    fromEmail: "ana@example.com",
    fromName: "Ana",
    subject: "Trial class?",
    bodyText: "Hi! Can I try a class this Saturday?",
    receivedAt: "2026-12-11T01:00:00Z",
    ...extra,
  });
  const emailId = reg.body.emailId as string;
  const cls = await call(classify, `/api/internal/emails/${emailId}`, { category, urgency: "normal", needsReply: true, summary: "Wants a trial class." }, { id: emailId }, "PATCH");
  expect(cls).toEqual({ status: 200, body: { ok: true, status: "drafting" } });
  return emailId;
}

const draftFor = (emailId: string, body: string, extra: Record<string, unknown> = {}) =>
  call(checkDraft, "/api/internal/tools/check-draft", {
    emailId,
    body: `${body}\n\n${SIGNATURE}`,
    citations: [{ chunkId, quote: "8am Trial class" }],
    model: "x-ai/grok-4.3",
    to: ["ana@example.com"],
    ...extra,
  });

const emailStatus = async (id: string) => (await db.select().from(inboundEmails).where(eq(inboundEmails.id, id)))[0]!.status;

describe("W1: a sample email goes from registered to awaiting approval", () => {
  it("passes every check, gets a Gmail draft id and an approval request", async () => {
    const emailId = await receive();

    const checked = await draftFor(emailId, "Hey Ana, trial classes run Saturdays at 8am and 10am. Want me to book you in?");
    expect(checked.status).toBe(200);
    expect(checked.body).toMatchObject({ version: 1, verdict: "pass", review: { verdict: "pass", model: "google/gemini-3.1-flash-lite" } });
    expect(checked.body.checks.every((c: { passed: boolean }) => c.passed)).toBe(true);
    expect(reviewedWith).toEqual(["google/gemini-3.1-flash-lite"]);

    const draftId = checked.body.draftId as string;
    expect(await call(recordDraft, "/api/internal/drafts", { draftId, gmailDraftId: "r-123" })).toEqual({
      status: 200,
      body: { draftId, status: "awaiting_approval" },
    });

    const approval = await call(requestApproval, "/api/internal/approvals", { draftId });
    expect(approval.status).toBe(201);
    expect(await emailStatus(emailId)).toBe("awaiting_approval");
    // Asking again doesn't create a second approval.
    expect((await call(requestApproval, "/api/internal/approvals", { draftId })).body).toEqual(approval.body);

    const pending = await call(pendingApprovals, "/api/internal/approvals/pending");
    expect(pending.body.items).toEqual([expect.objectContaining({ approvalId: approval.body.approvalId, draftId, emailId, subject: "Trial class?" })]);
  });

  it("holds a draft with a made-up price, without paying for the review", async () => {
    const emailId = await receive();
    const checked = await draftFor(emailId, "Hey Ana, trial classes are ₱499 on Saturdays at 8am.");
    expect(checked.body).toMatchObject({ verdict: "fail", review: { verdict: "skipped" } });
    expect(checked.body.checks.find((c: { rule: string }) => c.rule === "grounded_facts").reasons).toEqual([
      '"₱499" (money) isn\'t in the cited documents or the email.',
    ]);
    expect(reviewedWith).toEqual([]);
    expect(await emailStatus(emailId)).toBe("held");
    expect((await call(requestApproval, "/api/internal/approvals", { draftId: checked.body.draftId })).status).toBe(409);
  });

  it("holds a complaint even when the draft is fine", async () => {
    const emailId = await receive("complaint");
    const checked = await draftFor(emailId, "Hey Ana, sorry about that. The team will get back to you about Saturday at 8am.");
    expect(checked.body.verdict).toBe("fail");
    expect(await emailStatus(emailId)).toBe("held");
  });

  it("holds a draft when the reviewer reports an issue, and versions each new draft", async () => {
    const emailId = await receive();
    review = { verdict: "fail", issues: [{ type: "promise", quote: "you'll love it", reason: "A promise." }] };
    const first = await draftFor(emailId, "Hey Ana, Saturday at 8am works and you'll love it.");
    expect(first.body).toMatchObject({ version: 1, verdict: "fail", review: { issues: [{ type: "promise" }] } });

    review = { verdict: "pass", issues: [] };
    const second = await draftFor(emailId, "Hey Ana, Saturday at 8am works. See you there?", { revisionInstructions: "No promises." });
    expect(second.body).toMatchObject({ version: 2, verdict: "pass" });
    const statuses = await db.select({ v: drafts.version, s: drafts.status }).from(drafts).where(eq(drafts.emailId, emailId));
    expect(statuses.sort((a, b) => a.v - b.v)).toEqual([
      { v: 1, s: "superseded" },
      { v: 2, s: "awaiting_approval" },
    ]);
  });

  it("fails closed when the review can't run", async () => {
    const emailId = await receive();
    review = "error";
    const checked = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?");
    expect(checked.body).toMatchObject({ verdict: "fail", review: { verdict: "fail", error: expect.stringContaining("couldn't run") } });
    expect(await emailStatus(emailId)).toBe("held");
  });

  it("refuses a reviewer from the drafter's provider", async () => {
    const emailId = await receive();
    const checked = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?", { model: "google/gemini-3.7-flash" });
    expect(checked.body).toMatchObject({ verdict: "fail", review: { error: expect.stringContaining("No configured model is allowed") } });
    expect(reviewedWith).toEqual([]);
  });

  it("without `model`, takes the drafting model from the AI proxy's latest run for the email", async () => {
    const emailId = await receive();
    // The proxy fell back from xAI to Anthropic; the workflow's own run has no model and doesn't count.
    await db.insert(runs).values([
      { kind: "inbox_agent", source: "n8n", status: "succeeded", emailId },
      { kind: "inbox_agent", source: "n8n", status: "failed", emailId, model: "x-ai/grok-4.3", payload: { proxy: true } },
      { kind: "inbox_agent", source: "n8n", status: "succeeded", emailId, model: "anthropic/claude-haiku-5.5", payload: { proxy: true } },
    ]);

    const checked = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?", { model: undefined });
    expect(checked.body).toMatchObject({ verdict: "pass" });
    const [draft] = await db.select().from(drafts).where(eq(drafts.emailId, emailId));
    expect(draft?.model).toBe("anthropic/claude-haiku-5.5");
  });

  it("without `model` and no proxy run, refuses with 400 and records nothing", async () => {
    const emailId = await receive();
    const checked = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?", { model: undefined });
    expect(checked).toMatchObject({ status: 400, body: { error: { code: "unknown_draft_model" } } });
    expect(await db.select().from(drafts).where(eq(drafts.emailId, emailId))).toEqual([]);
    expect(reviewedWith).toEqual([]);
  });

  it("stops check-draft and approvals while paused", async () => {
    const emailId = await receive();
    const checked = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?");
    await updateSettings({ assistantPaused: true });
    expect((await draftFor(emailId, "Hey Ana, see you Saturday at 8am?")).status).toBe(423);
    expect((await call(requestApproval, "/api/internal/approvals", { draftId: checked.body.draftId })).status).toBe(423);
    // The Gmail draft id is still saved, so nothing is lost.
    const recorded = await call(recordDraft, "/api/internal/drafts", { draftId: checked.body.draftId, gmailDraftId: "r-paused" });
    expect(recorded).toEqual({ status: 423, body: { paused: true, draftId: checked.body.draftId } });
    expect((await db.select().from(drafts).where(eq(drafts.id, checked.body.draftId)))[0]!.gmailDraftId).toBe("r-paused");
  });

  it("replies to the Reply-To address when the email has one", async () => {
    const emailId = await receive("booking", { replyTo: "ana.work@example.com" });
    const toReplyTo = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?", { to: ["ana.work@example.com"] });
    expect(toReplyTo.body.verdict).toBe("pass");
    const toStranger = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?", { to: ["someone@else.com"] });
    expect(toStranger.body.checks.find((c: { rule: string }) => c.rule === "recipient").passed).toBe(false);
  });
});

describe("approve, send and follow up (W2, W6)", () => {
  async function awaitingDraft() {
    const emailId = await receive();
    const checked = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?");
    await call(requestApproval, "/api/internal/approvals", { draftId: checked.body.draftId });
    return { emailId, draftId: checked.body.draftId as string };
  }

  it("approves once, records the send and schedules the follow-up", async () => {
    const { emailId, draftId } = await awaitingDraft();
    expect(await approveDraft(draftId)).toEqual({ ok: true, message: expect.stringContaining("mocked") });
    // The send itself is a worker job (approval.decided), so a brief n8n outage is retried.
    const [job] = await sql<{ data: { draftId: string; decision: string } }[]>`select data from pgboss.job where name = 'approval.decided' and data->>'draftId' = ${draftId}`;
    expect(job?.data).toMatchObject({ draftId, decision: "approve" });
    expect((await approveDraft(draftId)).ok).toBe(false); // a double click decides once

    const sentAt = "2026-12-01T02:00:00Z";
    expect((await call(recordSent, "/api/internal/sent", { draftId, gmailMessageId: "gm-1", sentAt })).status).toBe(200);
    await call(recordSent, "/api/internal/sent", { draftId, gmailMessageId: "gm-1", sentAt }); // W2 retried
    expect(await db.$count(sentMessages)).toBe(1);
    expect(await emailStatus(emailId)).toBe("sent");

    const due = await call(dueFollowUps, "/api/internal/follow-ups/due");
    expect(due.body.items).toEqual([
      expect.objectContaining({ emailId, toEmail: "ana@example.com", dueAt: "2026-12-04T02:00:00.000Z" }), // +3 days
    ]);
    const id = due.body.items[0].followUpId;
    expect((await call(updateFollowUp, `/api/internal/follow-ups/${id}`, { status: "replied" }, { id }, "PATCH")).status).toBe(200);
    expect((await call(dueFollowUps, "/api/internal/follow-ups/due")).body.items).toEqual([]);
  });

  it("never approves or counts an eval draft (it has no Gmail draft behind it)", async () => {
    const emailId = await receive("booking", { gmailMessageId: `eval-${crypto.randomUUID()}-trial` });
    const checked = await draftFor(emailId, "Hey Ana, see you Saturday at 8am?");
    expect(checked.body.verdict).toBe("pass");
    expect(await approveDraft(checked.body.draftId)).toMatchObject({ ok: false, reason: "not_awaiting" });
    expect(await assistantStatus()).toMatchObject({ receivedToday: 0, awaitingApproval: 0, failedRunsToday: 0 });
  });

  it("counts approved-but-unsent drafts against the send limit", async () => {
    await updateSettings({ dailySendLimit: 1 });
    const first = await awaitingDraft();
    const second = await awaitingDraft();
    expect((await approveDraft(first.draftId)).ok).toBe(true);
    expect(await approveDraft(second.draftId)).toMatchObject({ ok: false, reason: "send_limit" });
  });

  it("refuses to approve while paused or past the daily send limit", async () => {
    const { draftId } = await awaitingDraft();
    await updateSettings({ assistantPaused: true });
    expect(await approveDraft(draftId)).toMatchObject({ ok: false, reason: "paused" });

    await updateSettings({ assistantPaused: false, dailySendLimit: 0 });
    expect(await approveDraft(draftId)).toMatchObject({ ok: false, reason: "send_limit" });
    expect((await call(getSettings, "/api/internal/settings")).body).toMatchObject({ sentToday: 0, sendLimitReached: true });
  });

  it("rejects, keeping the email in the dashboard; a rejected draft can't be sent", async () => {
    const { emailId, draftId } = await awaitingDraft();
    expect((await rejectDraft(draftId)).ok).toBe(true);
    expect(await emailStatus(emailId)).toBe("rejected");
    expect((await call(recordSent, "/api/internal/sent", { draftId, gmailMessageId: "gm-x" })).status).toBe(409);
  });
});

it("mirrors a Google Task idempotently", async () => {
  const task = { businessSlug: "voltline-fitness", googleTaskId: "gt-1", title: "Confirm Ana's trial class" };
  const first = await call(mirrorTask, "/api/internal/tasks", task);
  const again = await call(mirrorTask, "/api/internal/tasks", { ...task, title: "Confirm Ana's trial (updated)", status: "done" });
  expect(again.body.id).toBe(first.body.id);
  expect(await db.select({ title: tasks.title, status: tasks.status }).from(tasks)).toEqual([{ title: "Confirm Ana's trial (updated)", status: "done" }]);
});
