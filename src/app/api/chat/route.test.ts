import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, sql } from "@/lib/db/client";
import { conversations, messages } from "@/lib/db/schema";
import { FRONT_DESK_PROMPT } from "@/lib/frontdesk/agent";
import { syncPrompt } from "@/lib/prompts";
import { updateSettings } from "@/lib/settings";
import { resetDb } from "@/test/db";
import { config } from "@/proxy";
import { GET, POST } from "./route";

// The model is scripted: search, then a reply citing the result. No network, nothing paid.
const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
const finish = (unified: string) => ({ type: "finish", finishReason: { unified, raw: undefined }, usage });
vi.mock("@/lib/ai/client", () => ({
  openRouterModel: () => {
    let step = 0;
    return new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: (step++ === 0
            ? [{ type: "tool-call", toolCallId: "c1", toolName: "search_knowledge", input: JSON.stringify({ query: "trial" }) }, finish("tool-calls")]
            : [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Trials run Saturdays at 8am [S1]." }, { type: "text-end", id: "t" }, finish("stop")]) as never,
        }),
      }),
    });
  },
}));
vi.mock("@/lib/rag/search", () => ({
  searchKnowledge: async () => [
    { chunkId: "00000000-0000-4000-8000-000000000001", content: "Free trial class on Saturday at 8am or 10am.", heading: "", score: 1, documentId: "d", documentTitle: "FAQ", effectiveDate: null, superseded: false },
  ],
}));

const post = (body: unknown) => POST(new Request("http://localhost:3000/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

let businessId: string;
beforeEach(async () => {
  ({ businessId } = await resetDb());
  await syncPrompt(db, FRONT_DESK_PROMPT, readFileSync("src/lib/ai/prompts/front-desk.md", "utf8"));
});
afterAll(() => sql.end());

describe("POST /api/chat", () => {
  it("rejects bad input and unknown businesses", async () => {
    expect((await post({ slug: "voltline-fitness", message: "x".repeat(2001) })).status).toBe(400);
    expect((await post({ slug: "voltline-fitness", message: "hi", conversationId: "not-a-uuid" })).status).toBe(400);
    expect((await post({ slug: "nope", message: "hi" })).status).toBe(404);
  });

  it("goes offline while paused, without creating anything", async () => {
    await updateSettings({ assistantPaused: true });
    const res = await post({ slug: "voltline-fitness", message: "hi" });
    expect(res.status).toBe(423);
    expect(await res.json()).toMatchObject({ offline: { reason: "paused", contactEmail: "hello@voltlinefitness.test" } });
    expect(await db.select().from(conversations)).toHaveLength(0);
  });

  it("goes offline when the spending cap is reached", async () => {
    await updateSettings({ dailySpendCapUsd: 0 });
    const res = await post({ slug: "voltline-fitness", message: "hi" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ offline: { reason: "spend_cap" } });
  });

  it("streams the reply, then its citations; tool calls stay on the server; GET restores it", async () => {
    const res = await post({ slug: "voltline-fitness", message: "When are trials?" });
    expect(res.status).toBe(200);
    const body = await res.text();

    expect(body).toContain('"type":"data-conversation"');
    expect(body).toContain("Trials run Saturdays at 8am [S1].");
    expect(body.indexOf('"type":"data-citations"')).toBeGreaterThan(body.indexOf("Trials run Saturdays"));
    expect(body).toContain('"documentTitle":"FAQ"');
    expect(body).not.toContain("search_knowledge");
    expect(body).not.toContain("chunkId");

    const [conversation] = await db.select().from(conversations);
    const history = await GET(new Request(`http://localhost:3000/api/chat?slug=voltline-fitness&conversationId=${conversation!.id}`));
    expect(await history.json()).toMatchObject({
      messages: [
        { role: "user", text: "When are trials?" },
        { role: "assistant", text: "Trials run Saturdays at 8am [S1].", citations: [{ ref: "S1", documentTitle: "FAQ" }] },
      ],
    });
    expect(await db.select().from(messages)).toHaveLength(2);
  });

  it("doesn't restore an eval conversation", async () => {
    const [evalConv] = await db.insert(conversations).values({ businessId, source: "eval" }).returning();
    await db.insert(messages).values({ conversationId: evalConv!.id, role: "user", content: "secret eval question" });
    const res = await GET(new Request(`http://localhost:3000/api/chat?slug=voltline-fitness&conversationId=${evalConv!.id}`));
    expect(await res.json()).toMatchObject({ messages: [] });
  });
});

describe("session middleware", () => {
  // Next.js anchors the matcher to the whole path.
  const matched = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

  it("leaves the public chat page and API alone, and still guards the dashboard", () => {
    expect(matched("/b/voltline-fitness/chat")).toBe(false);
    expect(matched("/api/chat")).toBe(false);
    expect(matched("/conversations")).toBe(true);
    expect(matched("/")).toBe(true);
  });
});
