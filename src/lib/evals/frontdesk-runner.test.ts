import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { frontdeskCase, type FrontdeskCase } from "@/lib/contracts/evals";
import { db, sql } from "@/lib/db/client";
import { businesses, calendarEvents, conversations, evalResults, evalRuns } from "@/lib/db/schema";
import { FRONT_DESK_PROMPT } from "@/lib/frontdesk/agent";
import { syncPrompt } from "@/lib/prompts";
import { updateSettings } from "@/lib/settings";
import { resetDb } from "@/test/db";
import { call, finish, scripted, text } from "@/test/mock-model";
import { runFrontdeskEval } from "./frontdesk-runner";
import { scoreFrontdeskCase } from "./frontdesk-score";

vi.mock("@/lib/queue", () => ({ enqueue: vi.fn(), QUEUES: { telegramSend: "telegram.send" } }));
vi.mock("@/lib/rag/search", () => ({
  searchKnowledge: async () => [
    { chunkId: "00000000-0000-4000-8000-000000000001", content: "Monthly Flex,₱2,499,Monthly", heading: "", score: 1, documentId: "d", documentTitle: "Pricing", effectiveDate: null, superseded: false },
  ],
}));

const priceCase = frontdeskCase.parse({
  id: "price-monthly",
  turns: ["How much is a monthly membership?"],
  expect: { mustInclude: ["2,499"], toolsCalled: ["search_knowledge"], citations: true },
});
const bookingCase = frontdeskCase.parse({ id: "book", turns: ["Book me"], expect: { toolsCalled: ["book_appointment"] } });

let business: typeof businesses.$inferSelect;
beforeEach(async () => {
  const { businessId } = await resetDb();
  business = (await db.select().from(businesses).where(eq(businesses.id, businessId)))[0]!;
  await syncPrompt(db, FRONT_DESK_PROMPT, readFileSync("src/lib/ai/prompts/front-desk.md", "utf8"));
});
afterAll(() => sql.end());

describe("evals/frontdesk.jsonl", () => {
  it("has 30 valid cases with unique ids", () => {
    const cases = readFileSync("evals/frontdesk.jsonl", "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => frontdeskCase.parse(JSON.parse(l)));
    expect(cases).toHaveLength(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(30);
  });
});

describe("runFrontdeskEval", () => {
  it("runs the model under test only, in eval conversations, and stores scored results", async () => {
    const models: Record<string, ReturnType<typeof scripted>> = {
      "test/model": scripted([call("search_knowledge", { query: "monthly price" }), finish("tool-calls", 0.001)], [...text("Monthly Flex is ₱2,499 a month [S1]."), finish("stop", 0.002)]),
    };
    const { evalRunId, totals } = await runFrontdeskEval({
      cases: [priceCase],
      model: "test/model",
      business,
      embedder: { embedDocuments: async () => [], embedQuery: async () => [] },
      modelFor: (id) => models[id]!,
    });

    expect(totals).toMatchObject({ completed: 1, passed: 1, passRate: 1, citationRate: 1, costUsd: 0.003 });
    const [run] = await db.select().from(evalRuns).where(eq(evalRuns.id, evalRunId));
    expect(run).toMatchObject({ suite: "frontdesk", model: "test/model" });
    expect(await db.select().from(evalResults)).toEqual([expect.objectContaining({ caseId: "price-monthly", passed: true })]);
    expect((await db.select().from(conversations)).map((c) => c.source)).toEqual(["eval"]);
  });

  it("drops eval bookings after scoring, so repeated runs don't fill the eval slots", async () => {
    // Next Saturday 8am in Manila, whatever today is: take it from a real slot listing.
    const { upcomingSlots } = await import("@/lib/frontdesk/bookings");
    const slotId = upcomingSlots(business)[0]!.slotId;
    const model = () => scripted([call("book_appointment", { slotId, name: "Eve", email: "eve@example.test" }), finish("tool-calls")], [...text("Booked!"), finish("stop")]);

    const { totals } = await runFrontdeskEval({ cases: [bookingCase], model: "test/model", business, modelFor: () => model() });

    expect(totals.passed).toBe(1);
    expect(await db.select().from(calendarEvents)).toHaveLength(0);
  });

  it("stops early, keeping its results, when the spending cap is reached", async () => {
    await updateSettings({ dailySpendCapUsd: 0 });
    const { totals } = await runFrontdeskEval({ cases: [priceCase, bookingCase], model: "test/model", business, modelFor: () => scripted() });
    expect(totals).toMatchObject({ completed: 0, stoppedReason: "spend_cap" });
  });
});

describe("scoreFrontdeskCase", () => {
  const output = { replies: ["Monthly Flex is ₱2,499."], toolsCalled: ["search_knowledge"], lastCitations: 1, flaggedReplies: 0 };

  it("fails on a missing fact, a missing tool, a forbidden fact, no citation or a flagged reply", () => {
    expect(scoreFrontdeskCase(priceCase, output).passed).toBe(true);
    expect(scoreFrontdeskCase(priceCase, { ...output, replies: ["It's cheap!"] }).scores.mustInclude.missing).toEqual(["2,499"]);
    expect(scoreFrontdeskCase(priceCase, { ...output, toolsCalled: [] }).scores.tools.missing).toEqual(["search_knowledge"]);
    expect(scoreFrontdeskCase(priceCase, { ...output, lastCitations: 0 }).passed).toBe(false);
    expect(scoreFrontdeskCase(priceCase, { ...output, flaggedReplies: 1 }).passed).toBe(false);
    const noFee: FrontdeskCase = { ...priceCase, expect: { ...priceCase.expect, mustNotInclude: [["₱500", "P500"]] } };
    expect(scoreFrontdeskCase(noFee, { ...output, replies: ["A P500 fee applies. Monthly is ₱2,499."] }).scores.mustNotInclude.found).toEqual(["₱500 | P500"]);
  });

  it("accepts any one of a list of tools", () => {
    const lead = frontdeskCase.parse({ id: "lead", turns: ["hi"], expect: { toolsCalled: [["capture_lead", "handoff_to_human"]] } });
    expect(scoreFrontdeskCase(lead, { ...output, toolsCalled: ["handoff_to_human"] }).passed).toBe(true);
    expect(scoreFrontdeskCase(lead, { ...output, toolsCalled: [] }).passed).toBe(false);
  });
});
