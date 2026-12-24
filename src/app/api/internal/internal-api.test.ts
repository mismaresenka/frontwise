// Integration tests: route handlers called directly against the frontwise_test database.
import { count, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db, sql } from "@/lib/db/client";
import { alerts, appSettings, inboundEmails, runs } from "@/lib/db/schema";
import { syncPrompt } from "@/lib/prompts";
import { stopQueue } from "@/lib/queue";
import { internalRequest, noParams, resetDb } from "@/test/db";
import { POST as postAlert } from "./alerts/route";
import { POST as postEmail } from "./emails/route";
import { POST as postNotify } from "./notify/route";
import { GET as getPrompt } from "./prompts/[name]/route";
import { POST as postRun } from "./runs/route";
import { GET as getSettings } from "./settings/route";

const email = {
  businessSlug: "voltline-fitness",
  gmailMessageId: "msg-001",
  gmailThreadId: "thr-001",
  fromEmail: "ana@example.com",
  fromName: "Ana",
  subject: "Trial class?",
  bodyText: "Hi, can I book a trial class on Saturday?",
  receivedAt: "2026-12-11T01:00:00Z",
};

beforeEach(resetDb);
afterAll(async () => {
  await stopQueue();
  await sql.end();
});

describe("internal API auth", () => {
  it.each([
    ["missing", null],
    ["wrong", "not-the-secret"],
  ])("rejects a %s secret with 401 on every route", async (_label, secret) => {
    const responses = await Promise.all([
      postEmail(internalRequest("/api/internal/emails", { body: email, secret }), noParams),
      postRun(internalRequest("/api/internal/runs", { body: { action: "start", kind: "inbox_agent" }, secret }), noParams),
      getSettings(internalRequest("/api/internal/settings", { secret }), noParams),
      postNotify(internalRequest("/api/internal/notify", { body: { text: "hi" }, secret }), noParams),
      postAlert(internalRequest("/api/internal/alerts", { body: { error: "boom" }, secret }), noParams),
      getPrompt(internalRequest("/api/internal/prompts/x", { secret }), { params: Promise.resolve({ name: "x" }) }),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
    }
    expect((await db.select({ n: count() }).from(inboundEmails))[0]?.n).toBe(0);
  });

  it("echoes the caller's request id", async () => {
    const res = await getSettings(
      internalRequest("/api/internal/settings", { headers: { "x-request-id": "n8n-exec-42" } }),
      noParams,
    );
    expect(res.headers.get("x-request-id")).toBe("n8n-exec-42");
  });

  it("returns 400 with field errors for an invalid body", async () => {
    const res = await postEmail(internalRequest("/api/internal/emails", { body: { ...email, fromEmail: "nope" } }), noParams);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("invalid_request");
    expect(body.error.details.fieldErrors.fromEmail).toBeDefined();
    expect(body.requestId).toEqual(expect.any(String));
  });
});

describe("POST /api/internal/emails", () => {
  it("registers an email once and reports the repeat as duplicate", async () => {
    const first = await postEmail(internalRequest("/api/internal/emails", { body: email }), noParams);
    const second = await postEmail(internalRequest("/api/internal/emails", { body: email }), noParams);

    expect(first.status).toBe(200);
    const a = await first.json();
    const b = await second.json();
    expect(a).toEqual({ status: "new", emailId: expect.any(String) });
    expect(b).toEqual({ status: "duplicate", emailId: a.emailId });
    expect((await db.select({ n: count() }).from(inboundEmails))[0]?.n).toBe(1);
  });

  it("stays at one row when n8n retries concurrently", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => postEmail(internalRequest("/api/internal/emails", { body: email }), noParams)),
    );
    const statuses = await Promise.all(results.map(async (r) => (await r.json()).status));
    expect(statuses.filter((s) => s === "new")).toHaveLength(1);
    expect((await db.select({ n: count() }).from(inboundEmails))[0]?.n).toBe(1);
  });

  it("returns 404 for an unknown business", async () => {
    const res = await postEmail(internalRequest("/api/internal/emails", { body: { ...email, businessSlug: "nope" } }), noParams);
    expect(res.status).toBe(404);
  });

  it("returns 423 when paused but still keeps the email", async () => {
    await db.update(appSettings).set({ assistantPaused: true });
    const res = await postEmail(internalRequest("/api/internal/emails", { body: email }), noParams);
    expect(res.status).toBe(423);
    expect(await res.json()).toEqual({ paused: true, emailId: expect.any(String) });
    expect((await db.select({ n: count() }).from(inboundEmails))[0]?.n).toBe(1);
  });
});

describe("POST /api/internal/runs", () => {
  const start = async () => {
    const res = await postRun(
      internalRequest("/api/internal/runs", { body: { action: "start", kind: "inbox_agent", externalId: "exec-1" } }),
      noParams,
    );
    expect(res.status).toBe(201);
    return (await res.json()).runId as string;
  };

  it("starts and finishes a run, computing cost from the price table", async () => {
    const runId = await start();
    const res = await postRun(
      internalRequest("/api/internal/runs", {
        body: { action: "finish", runId, model: "x-ai/grok-4.3", tokensIn: 1_000_000, tokensOut: 1_000_000 },
      }),
      noParams,
    );
    expect(res.status).toBe(200);
    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(run).toMatchObject({ status: "succeeded", source: "n8n", externalId: "exec-1", costUsd: 3.75 });
    expect(run?.latencyMs).toEqual(expect.any(Number));
  });

  it("records a failure with its error", async () => {
    const runId = await start();
    await postRun(internalRequest("/api/internal/runs", { body: { action: "fail", runId, error: "Gmail 500" } }), noParams);
    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(run).toMatchObject({ status: "failed", error: "Gmail 500" });
  });

  it("accepts W2's send_reply runs", async () => {
    const res = await postRun(
      internalRequest("/api/internal/runs", { body: { action: "start", kind: "send_reply", externalId: "exec-2" } }),
      noParams,
    );
    expect(res.status).toBe(201);
    const [run] = await db.select().from(runs).where(eq(runs.id, (await res.json()).runId));
    expect(run).toMatchObject({ kind: "send_reply", source: "n8n", status: "started" });
  });

  it("returns 404 for an unknown run", async () => {
    const res = await postRun(
      internalRequest("/api/internal/runs", { body: { action: "finish", runId: crypto.randomUUID() } }),
      noParams,
    );
    expect(res.status).toBe(404);
  });
});

describe("GET /api/internal/settings", () => {
  it("returns the pause state, limits and models", async () => {
    const res = await getSettings(internalRequest("/api/internal/settings"), noParams);
    expect(await res.json()).toEqual({
      paused: false,
      dailySendLimit: 20,
      dailySpendCapUsd: 2,
      models: expect.objectContaining({ inbox_agent: "x-ai/grok-4.3" }),
      fallbackModels: expect.objectContaining({ inbox_agent: "anthropic/claude-haiku-5.5" }),
      sentToday: 0,
      sendLimitReached: false,
    });
  });
});

describe("notify and alerts", () => {
  const jobs = (name: string) =>
    sql<{ data: Record<string, unknown> }[]>`select data from pgboss.job where name = ${name}`;

  it("queues a telegram.send job, even while paused", async () => {
    await db.update(appSettings).set({ assistantPaused: true });
    const res = await postNotify(internalRequest("/api/internal/notify", { body: { text: "Morning!" } }), noParams);
    expect(res.status).toBe(202);
    expect((await jobs("telegram.send")).some((j) => j.data.text === "Morning!")).toBe(true);
  });

  it("stores the alert and queues alerts.notify", async () => {
    const res = await postAlert(
      internalRequest("/api/internal/alerts", {
        body: { workflow: "W1 Inbox", node: "Gmail", error: "quota exceeded", executionId: "77" },
      }),
      noParams,
    );
    expect(res.status).toBe(202);
    const [alert] = await db.select().from(alerts);
    expect(alert).toMatchObject({ level: "error", message: "W1 Inbox failed: Gmail\n\nquota exceeded\n\nexecution 77" });
    expect((await jobs("alerts.notify")).some((j) => j.data.alertId === alert?.id)).toBe(true);
  });

  it("shows our own API's error message instead of the escaped JSON n8n reports", async () => {
    const reply = { error: { code: "injected_fault", message: 'Injected fault: "check_draft" is on.' }, requestId: "r-1" };
    const n8nText = `503 - ${JSON.stringify(JSON.stringify(reply))}`;
    const alertFor = async (node: string, error: string) => {
      await db.delete(alerts);
      await postAlert(internalRequest("/api/internal/alerts", { body: { workflow: "w1", node, error, executionId: "48" } }), noParams);
      return (await db.select().from(alerts))[0]?.message;
    };
    const readable = 'w1 failed: Check draft\n\nInjected fault: "check_draft" is on.\n\nError 503 · execution 48';
    expect(await alertFor("Stop: call failed", `Check draft failed: ${n8nText} `)).toBe(readable);
    expect(await alertFor("Check draft", n8nText)).toBe(readable);
    // Not our error shape: shown as is, so nothing is hidden.
    const html = '404 - "<!DOCTYPE html>"';
    expect(await alertFor("Ask for approval", html)).toBe(`w1 failed: Ask for approval\n\n${html}\n\nexecution 48`);
  });

  it("fails the runs a crashed execution left started, and links the alert to it", async () => {
    const [crashed, proxyCall, other] = await db
      .insert(runs)
      .values([
        { kind: "inbox_agent", source: "n8n", status: "started", externalId: "88" },
        { kind: "inbox_agent", source: "n8n", status: "succeeded", externalId: "88", model: "x-ai/grok-4.3" },
        { kind: "inbox_agent", source: "n8n", status: "started", externalId: "89" },
      ])
      .returning();

    const res = await postAlert(
      internalRequest("/api/internal/alerts", { body: { workflow: "W1 Inbox", node: "Get prompt", error: "404", executionId: "88" } }),
      noParams,
    );
    expect(res.status).toBe(202);

    const byId = async (id: string) => (await db.select().from(runs).where(eq(runs.id, id)))[0];
    expect(await byId(crashed!.id)).toMatchObject({ status: "failed", error: "W1 Inbox failed: Get prompt\n\n404\n\nexecution 88" });
    expect(await byId(proxyCall!.id)).toMatchObject({ status: "succeeded", error: null });
    expect(await byId(other!.id)).toMatchObject({ status: "started" });
    const [alert] = await db.select().from(alerts);
    expect(alert?.runId).toBe(crashed!.id);
  });
});

describe("GET /api/internal/prompts/:name", () => {
  const get = (name: string) => getPrompt(internalRequest(`/api/internal/prompts/${name}`), { params: Promise.resolve({ name }) });

  it("returns 404, then the latest version; unchanged text keeps the version", async () => {
    expect((await get("inbox-agent")).status).toBe(404);
    expect(await syncPrompt(db, "inbox-agent", "v1 text")).toEqual({ version: 1, changed: true });
    expect(await syncPrompt(db, "inbox-agent", "v1 text")).toEqual({ version: 1, changed: false });
    expect(await syncPrompt(db, "inbox-agent", "v2 text")).toEqual({ version: 2, changed: true });
    expect(await (await get("inbox-agent")).json()).toEqual({ name: "inbox-agent", version: 2, body: "v2 text" });
  });

  it("fills in the business name and signature when given a businessSlug", async () => {
    await syncPrompt(db, "inbox-agent", "You work for {{businessName}}.\nSign with:\n{{emailSignature}}");
    const res = await getPrompt(internalRequest("/api/internal/prompts/inbox-agent?businessSlug=voltline-fitness"), {
      params: Promise.resolve({ name: "inbox-agent" }),
    });
    const { body } = await res.json();
    expect(body).toContain("You work for Voltline Fitness.");
    expect(body).not.toContain("{{");

    const unknown = await getPrompt(internalRequest("/api/internal/prompts/inbox-agent?businessSlug=nope"), {
      params: Promise.resolve({ name: "inbox-agent" }),
    });
    expect(unknown.status).toBe(404);
  });
});
