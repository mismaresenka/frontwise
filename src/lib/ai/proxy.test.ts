import { asc } from "drizzle-orm";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { env } from "@/env";
import { db, sql } from "@/lib/db/client";
import { inboundEmails, runs } from "@/lib/db/schema";
import { updateSettings } from "@/lib/settings";
import { resetDb } from "@/test/db";
import { proxyChatCompletions, SseScanner } from "./proxy";

// Fake OpenRouter. Models named "*down*" answer 500, "*bad*" answer 400. Nothing paid is ever called.
const received: Record<string, unknown>[] = [];
const completion = (model: string) => ({
  id: "gen-1",
  object: "chat.completion",
  model,
  choices: [{ index: 0, message: { role: "assistant", content: `hi from ${model}` }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cost: 0.0042 },
});

// A stream as OpenRouter sends it: a keep-alive comment, content chunks, a usage chunk, then [DONE].
// The usage chunk is split across two network chunks to prove the scanner buffers partial lines.
const sseChunks = [
  ": OPENROUTER PROCESSING\n\n",
  'data: {"id":"gen-2","choices":[{"index":0,"delta":{"role":"assistant","content":"Hey "}}]}\n\n',
  'data: {"id":"gen-2","choices":[{"index":0,"delta":{"content":"Ana"},"finish_reason":"stop"}]}\n\n',
  'data: {"id":"gen-2","choices":[{"index":0,"delta":{"content":""},"finish_reason":"stop"}],"usa',
  'ge":{"prompt_tokens":500,"completion_tokens":20,"cost":0.0011}}\n\n',
  "data: [DONE]\n\n",
];
const streamOf = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });

const server = setupServer(
  http.post("http://openrouter.test/api/v1/chat/completions", async ({ request }) => {
    const body = (await request.json()) as { model: string; stream?: boolean };
    received.push(body);
    if (body.model.includes("down")) return HttpResponse.json({ error: { message: "upstream down" } }, { status: 500 });
    if (body.model.includes("bad")) return HttpResponse.json({ error: { message: "bad request" } }, { status: 400 });
    if (body.model.includes("broken-stream")) {
      return new HttpResponse(
        streamOf([sseChunks[1]!, 'data: {"error":{"message":"provider crashed"},"choices":[{"finish_reason":"error"}]}\n\n']),
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    if (body.model.includes("timeout")) {
      return HttpResponse.json({ id: "gen-1", error: { message: "Provider timed out after 11349ms", code: 504 } });
    }
    if (body.stream) return new HttpResponse(streamOf(sseChunks), { headers: { "content-type": "text/event-stream" } });
    return HttpResponse.json(completion(body.model));
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(async () => {
  received.length = 0;
  await resetDb();
  await updateSettings({
    models: { inbox_agent: "x-ai/grok-4.3", briefing: "x-ai/grok-4.3" },
    fallbackModels: { inbox_agent: "anthropic/claude-haiku-5.5" },
  });
});
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await sql.end();
});

function proxyRequest(
  body: Record<string, unknown> = {},
  headers: Record<string, string | null> = {},
): Request {
  const h = new Headers({
    "content-type": "application/json",
    "x-internal-secret": env.INTERNAL_API_SECRET,
    "x-frontwise-job": "inbox_agent",
  });
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) h.delete(name);
    else h.set(name, value);
  }
  return new Request("http://localhost:3000/api/llm/v1/chat/completions", {
    method: "POST",
    headers: h,
    body: JSON.stringify({ model: "frontwise", messages: [{ role: "user", content: "hi" }], ...body }),
  });
}
const allRuns = () => db.select().from(runs).orderBy(asc(runs.createdAt));

describe("proxy: auth and input", () => {
  it("rejects a missing or wrong secret with 401 and calls nothing", async () => {
    for (const secret of [null, "wrong"]) {
      const res = await proxyChatCompletions(proxyRequest({}, { "x-internal-secret": secret }));
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: { type: "unauthorized" } });
    }
    expect(received).toHaveLength(0);
    expect(await allRuns()).toHaveLength(0);
  });

  it("rejects an unknown job and a body without messages with 400", async () => {
    expect((await proxyChatCompletions(proxyRequest({}, { "x-frontwise-job": "nope" }))).status).toBe(400);
    expect((await proxyChatCompletions(proxyRequest({}, { "x-frontwise-job": null }))).status).toBe(400);
    expect((await proxyChatCompletions(proxyRequest({ messages: [] }))).status).toBe(400);
    expect(received).toHaveLength(0);
  });
});

describe("proxy: JSON responses", () => {
  it("uses the job's model from Settings, forwards the rest unchanged, and logs the run with its cost", async () => {
    const tools = [{ type: "function", function: { name: "knowledge_search", parameters: { type: "object" } } }];
    const res = await proxyChatCompletions(
      proxyRequest({ tools, temperature: 0.2 }, { "x-n8n-execution-id": "123", "x-frontwise-eval": "run1:case7" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ model: "x-ai/grok-4.3", choices: [{ message: { content: "hi from x-ai/grok-4.3" } }] });
    expect(received[0]).toMatchObject({ model: "x-ai/grok-4.3", tools, temperature: 0.2 });
    const [run] = await allRuns();
    expect(run).toMatchObject({
      kind: "inbox_agent",
      source: "n8n",
      status: "succeeded",
      model: "x-ai/grok-4.3",
      externalId: "123",
      tokensIn: 1000,
      tokensOut: 200,
      costUsd: 0.0042,
      payload: { proxy: true, evalCase: "run1:case7" },
    });
  });

  it("uses x-frontwise-model instead of the setting, with no fallback (evals)", async () => {
    await proxyChatCompletions(proxyRequest({}, { "x-frontwise-model": "x-ai/grok-4.7" }));
    expect(received.map((b) => b.model)).toEqual(["x-ai/grok-4.7"]);

    const res = await proxyChatCompletions(proxyRequest({}, { "x-frontwise-model": "x-ai/down-model" }));
    expect(res.status).toBe(500);
    expect(received.map((b) => b.model)).toEqual(["x-ai/grok-4.7", "x-ai/down-model"]);
  });

  it("falls back once when the primary model fails with a 5xx", async () => {
    await updateSettings({ models: { inbox_agent: "x-ai/down-model" } });
    const res = await proxyChatCompletions(proxyRequest());

    expect(res.status).toBe(200);
    expect(received.map((b) => b.model)).toEqual(["x-ai/down-model", "anthropic/claude-haiku-5.5"]);
    const [failed, fallback] = await allRuns();
    expect(failed).toMatchObject({ status: "failed", model: "x-ai/down-model" });
    expect(failed?.error).toContain("OpenRouter HTTP 500");
    expect(fallback).toMatchObject({ status: "succeeded", payload: { fallbackFrom: "x-ai/down-model" } });
  });

  it("treats a 200 that holds only an error as a failure: falls back, or answers 502 for an eval model", async () => {
    await updateSettings({ models: { inbox_agent: "x-ai/timeout-model" } });
    expect((await proxyChatCompletions(proxyRequest())).status).toBe(200);
    expect(received.map((b) => b.model)).toEqual(["x-ai/timeout-model", "anthropic/claude-haiku-5.5"]);
    const [failed] = await allRuns();
    expect(failed).toMatchObject({ status: "failed", model: "x-ai/timeout-model" });
    expect(failed?.error).toContain("Provider timed out");

    received.length = 0;
    const res = await proxyChatCompletions(proxyRequest({}, { "x-frontwise-model": "x-ai/timeout-model" }));
    expect(res.status).toBe(502);
    expect(received).toHaveLength(1);
  });

  it("passes a 4xx through without falling back", async () => {
    await updateSettings({ models: { inbox_agent: "x-ai/bad-model" } });
    const res = await proxyChatCompletions(proxyRequest());

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { message: "bad request" } });
    expect(received).toHaveLength(1);
  });

  it("links the run to a known email and drops an unknown email id", async () => {
    const { businessId } = await resetDb();
    await updateSettings({ models: { inbox_agent: "x-ai/grok-4.3" } });
    const [email] = await db
      .insert(inboundEmails)
      .values({ businessId, gmailMessageId: "m1", gmailThreadId: "t1", fromEmail: "ana@example.test", receivedAt: new Date() })
      .returning();

    await proxyChatCompletions(proxyRequest({}, { "x-frontwise-email-id": email!.id }));
    await proxyChatCompletions(proxyRequest({}, { "x-frontwise-email-id": crypto.randomUUID() }));

    const [linked, unlinked] = await allRuns();
    expect(linked?.emailId).toBe(email!.id);
    expect(unlinked).toMatchObject({ status: "succeeded", emailId: null });
  });
});

describe("proxy: pause switch and spending cap", () => {
  it("returns 423 while paused for jobs that lead to sending, but lets the briefing through", async () => {
    await updateSettings({ assistantPaused: true });

    const blocked = await proxyChatCompletions(proxyRequest());
    expect(blocked.status).toBe(423);
    expect(await blocked.json()).toMatchObject({ paused: true });

    const briefing = await proxyChatCompletions(proxyRequest({}, { "x-frontwise-job": "briefing" }));
    expect(briefing.status).toBe(200);
    expect(received).toHaveLength(1);
  });

  it("returns 402 once today's spend reaches the cap", async () => {
    await updateSettings({ dailySpendCapUsd: 0.01 }); // the column keeps two decimals
    expect((await proxyChatCompletions(proxyRequest())).status).toBe(200); // spends 0.0042
    await db.insert(runs).values({ kind: "briefing", source: "n8n", status: "succeeded", costUsd: 0.006 });

    const res = await proxyChatCompletions(proxyRequest());
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ error: { type: "spend_cap" } });
    expect(received).toHaveLength(1);
  });
});

describe("proxy: streaming", () => {
  it("passes the stream through byte for byte and records usage from the last chunk", async () => {
    const res = await proxyChatCompletions(proxyRequest({ stream: true }));

    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(await res.text()).toBe(sseChunks.join(""));
    const [run] = await allRuns();
    expect(run).toMatchObject({ status: "succeeded", tokensIn: 500, tokensOut: 20, costUsd: 0.0011 });
  });

  it("marks the run failed when OpenRouter sends an error mid-stream", async () => {
    await updateSettings({ models: { inbox_agent: "x-ai/broken-stream" } });
    const res = await proxyChatCompletions(proxyRequest({ stream: true }));

    expect(res.status).toBe(200);
    expect(await res.text()).toContain("provider crashed");
    const [run] = await allRuns();
    expect(run).toMatchObject({ status: "failed", error: "provider crashed" });
  });
});

describe("SseScanner", () => {
  it("ignores comments and [DONE], keeps the last usage, and buffers a line split across chunks", () => {
    const scanner = new SseScanner();
    for (const chunk of sseChunks) scanner.push(chunk);
    scanner.end();
    expect(scanner.usage).toEqual({ tokensIn: 500, tokensOut: 20, costUsd: 0.0011 });
    expect(scanner.error).toBeUndefined();
  });

  it("handles CRLF line endings and a final line without a newline", () => {
    const scanner = new SseScanner();
    scanner.push('data: {"usage":{"prompt_tokens":1,"completion_tokens":2,"cost":0.5}}\r\n\r\ndata: {"usage":{"prompt_tokens":3}}');
    scanner.end();
    expect(scanner.usage).toEqual({ tokensIn: 3, tokensOut: undefined, costUsd: undefined });
  });
});
