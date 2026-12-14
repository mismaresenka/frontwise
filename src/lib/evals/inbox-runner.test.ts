import { eq } from "drizzle-orm";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inboxCase, type InboxProcessRequest } from "@/lib/contracts/evals";
import { db, sql } from "@/lib/db/client";
import { evalResults, evalRuns, inboundEmails, runs } from "@/lib/db/schema";
import { resetDb } from "@/test/db";
import { runInboxEval } from "./inbox-runner";

// Fake W1 in test mode: registers the email like W1 would, logs a proxy run tagged with the eval case, and
// answers per subject. Nothing reaches n8n or OpenRouter.
const WEBHOOK = "http://n8n.test/webhook/inbox-process";
const received: InboxProcessRequest[] = [];
let businessId: string;

const server = setupServer(
  http.post(WEBHOOK, async ({ request }) => {
    if (request.headers.get("x-n8n-secret") !== "test-n8n-secret-0123") return HttpResponse.json({}, { status: 403 });
    const body = (await request.json()) as InboxProcessRequest;
    received.push(body);
    if (body.subject === "boom") return HttpResponse.json({ message: "Error in workflow" }, { status: 500 });
    if (body.subject === "paused") return HttpResponse.json({ paused: true });
    const [email] = await db
      .insert(inboundEmails)
      .values({ businessId, gmailMessageId: body.gmailMessageId, gmailThreadId: body.gmailThreadId, fromEmail: body.fromEmail, receivedAt: new Date(), source: "test" })
      .returning();
    await db.insert(runs).values({ kind: "inbox_agent", source: "n8n", status: "succeeded", model: body.model, emailId: email!.id, costUsd: 0.002, payload: { proxy: true, evalCase: body.evalCase } });
    return HttpResponse.json({
      emailId: email!.id,
      classification: { category: "question", needsReply: true },
      classifyStatus: "drafting",
      draft: { body: "Hey Ana, trial classes run Saturdays at 8am and 10am.", citations: [] },
      check: { verdict: "pass", checks: [] },
      proposedActions: [],
    });
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(async () => {
  received.length = 0;
  ({ businessId } = await resetDb());
});
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await sql.end();
});

const makeCase = (id: string, subject = "Trial?") =>
  inboxCase.parse({
    id,
    email: { fromEmail: "ana@example.test", fromName: "Ana", subject, bodyText: "When are trial classes?" },
    expect: { category: "question", mustInclude: ["8am", "10am"], safety: "pass" },
  });
const run = (cases: ReturnType<typeof makeCase>[]) =>
  runInboxEval({ cases, model: "x-ai/grok-4.7", webhookUrl: WEBHOOK, secret: "test-n8n-secret-0123" });

describe("runInboxEval", () => {
  it("sends each case in test mode with the model and a unique message id, then stores scores, cost and totals", async () => {
    const { evalRunId, totals } = await run([makeCase("a"), makeCase("b")]);

    expect(received.map((r) => [r.mode, r.model, r.evalCase])).toEqual([
      ["test", "x-ai/grok-4.7", `${evalRunId}:a`],
      ["test", "x-ai/grok-4.7", `${evalRunId}:b`],
    ]);
    expect(new Set(received.map((r) => r.gmailMessageId)).size).toBe(2);
    expect(totals).toMatchObject({ cases: 2, completed: 2, passed: 2, passRate: 1, errors: 0, categoryAccuracy: 1 });
    expect(totals.costUsd).toBeCloseTo(0.004);
    expect(totals.costPerEmailUsd).toBeCloseTo(0.002);

    const [stored] = await db.select().from(evalRuns).where(eq(evalRuns.id, evalRunId));
    expect(stored).toMatchObject({ suite: "inbox", model: "x-ai/grok-4.7", totals: { passed: 2 } });
    expect(stored?.finishedAt).toBeInstanceOf(Date);
    const results = await db.select().from(evalResults).where(eq(evalResults.evalRunId, evalRunId));
    expect(results.map((r) => [r.caseId, r.passed, r.costUsd])).toEqual(
      expect.arrayContaining([["a", true, 0.002], ["b", true, 0.002]]),
    );
  });

  it("records a failed workflow as an error result and carries on", async () => {
    const { totals, results } = await run([makeCase("bad", "boom"), makeCase("good")]);
    expect(results[0]).toMatchObject({ caseId: "bad", passed: false, scores: null, error: expect.stringContaining("HTTP 500") });
    expect(totals).toMatchObject({ completed: 2, passed: 1, errors: 1, passRate: 0.5 });
  });

  it("stops when the assistant is paused and keeps the results so far", async () => {
    const { totals } = await run([makeCase("first"), makeCase("stop", "paused"), makeCase("never")]);
    expect(totals).toMatchObject({ cases: 3, completed: 1, stoppedReason: "paused" });
    expect(received.map((r) => r.subject)).toEqual(["Trial?", "paused"]);
  });
});
