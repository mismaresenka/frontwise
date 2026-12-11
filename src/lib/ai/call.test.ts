import { generateText } from "ai";
import { asc } from "drizzle-orm";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, sql } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { startRun } from "@/lib/runs";
import { updateSettings } from "@/lib/settings";
import { resetDb } from "@/test/db";
import { AiBlockedError, aiCall, spentTodayUsd } from "./call";

// Fake OpenRouter: answers per model id; "down" models return 500. Nothing paid is ever called.
const requested: string[] = [];
const completion = (model: string) => ({
  id: "gen-1",
  object: "chat.completion",
  created: 0,
  model,
  choices: [{ index: 0, message: { role: "assistant", content: `hello from ${model}` }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cost: 0.0042 },
});
const server = setupServer(
  http.post("http://openrouter.test/api/v1/chat/completions", async ({ request }) => {
    const { model } = (await request.json()) as { model: string };
    requested.push(model);
    if (model.includes("down")) return HttpResponse.json({ error: { message: "upstream down", code: 500 } }, { status: 500 });
    return HttpResponse.json(completion(model));
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
beforeEach(async () => {
  requested.length = 0;
  await resetDb();
});
afterEach(() => server.resetHandlers());
afterAll(async () => {
  server.close();
  await sql.end();
});

const ask = (call: Parameters<Parameters<typeof aiCall>[1]>[0]) => generateText({ ...call, prompt: "hi" });
const allRuns = () => db.select().from(runs).orderBy(asc(runs.createdAt));

describe("aiCall", () => {
  it("logs a succeeded run with tokens and the cost OpenRouter reports", async () => {
    const result = await aiCall({ job: "briefing", kind: "briefing" }, ask);

    expect(result.text).toBe("hello from x-ai/grok-4.3");
    const [run] = await allRuns();
    expect(run).toMatchObject({
      kind: "briefing",
      source: "nextjs",
      status: "succeeded",
      model: "x-ai/grok-4.3",
      tokensIn: 1000,
      tokensOut: 200,
      costUsd: 0.0042,
    });
    expect(run!.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("falls back to the job's fallback model when the primary errors, logging both runs", async () => {
    await updateSettings({ models: { revise: "x-ai/down-model" }, fallbackModels: { revise: "google/gemini-3.7-flash" } });

    const result = await aiCall({ job: "revise", kind: "revise" }, ask);

    expect(result.text).toBe("hello from google/gemini-3.7-flash");
    const [failed, ok] = await allRuns();
    expect(failed).toMatchObject({ status: "failed", model: "x-ai/down-model" });
    expect(ok).toMatchObject({ status: "succeeded", model: "google/gemini-3.7-flash", payload: { fallbackFrom: "x-ai/down-model" } });
  });

  it("fails when the primary and the fallback both error", async () => {
    await updateSettings({ models: { revise: "x-ai/down-a" }, fallbackModels: { revise: "google/down-b" } });

    await expect(aiCall({ job: "revise", kind: "revise" }, ask)).rejects.toThrow();
    expect((await allRuns()).map((r) => r.status)).toEqual(["failed", "failed"]);
  }, 15_000); // two failing models, each with the SDK's ~2 s retry backoff: close to the 5 s default

  it("blocks calls that lead to sending while paused, before any request", async () => {
    await updateSettings({ assistantPaused: true });

    await expect(aiCall({ job: "revise", kind: "revise", leadsToSending: true }, ask)).rejects.toThrow(AiBlockedError);
    expect(requested).toEqual([]);
    // Calls that can't send (e.g. the briefing summary) still work while paused.
    await expect(aiCall({ job: "briefing", kind: "briefing" }, ask)).resolves.toBeDefined();
  });

  it("blocks every call once today's spend reaches the cap", async () => {
    await updateSettings({ dailySpendCapUsd: 1 });
    await startRun({ kind: "inbox_agent", source: "n8n", status: "succeeded", costUsd: 1.25 });

    expect(await spentTodayUsd()).toBeCloseTo(1.25);
    await expect(aiCall({ job: "briefing", kind: "briefing" }, ask)).rejects.toMatchObject({ reason: "spend_cap" });
    expect(requested).toEqual([]);
  });
});
