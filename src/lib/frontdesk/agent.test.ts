import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { readFileSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiBlockedError } from "@/lib/ai/call";
import { db, sql } from "@/lib/db/client";
import { businesses, calendarEvents, conversations, messages, runs, unansweredQuestions } from "@/lib/db/schema";
import { syncPrompt } from "@/lib/prompts";
import { enqueue } from "@/lib/queue";
import { updateSettings } from "@/lib/settings";
import { resetDb } from "@/test/db";
import { FRONT_DESK_PROMPT, respond, stripRefs, TurnLimitError } from "./agent";
import { openConversation, MAX_VISITOR_TURNS, saveMessage } from "./conversations";

// Nothing paid or networked: a scripted model, a fixed search result, and a fake queue.
vi.mock("@/lib/queue", () => ({ enqueue: vi.fn(async () => "job-1"), QUEUES: { telegramSend: "telegram.send" } }));
vi.mock("@/lib/rag/search", () => ({
  searchKnowledge: vi.fn(async () => [
    {
      chunkId: "00000000-0000-4000-8000-000000000001",
      content: "First visit? Try a free trial class on Saturday at 8am or 10am.",
      heading: "FAQ > Trial classes",
      score: 0.03,
      documentId: "00000000-0000-4000-8000-0000000000d1",
      documentTitle: "FAQ",
      effectiveDate: "2026-10-15",
      superseded: false,
    },
  ]),
}));

type Chunk = Record<string, unknown>;
const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
});
const finish = (reason: "stop" | "tool-calls", cost?: number): Chunk => ({
  type: "finish",
  finishReason: { unified: reason, raw: undefined },
  usage: usage(100, 20),
  ...(cost !== undefined && { providerMetadata: { openrouter: { usage: { cost } } } }),
});
const text = (t: string): Chunk[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: t },
  { type: "text-end", id: "t" },
];
const call = (toolName: string, input: unknown, id = `call-${toolName}`): Chunk => ({
  type: "tool-call",
  toolCallId: id,
  toolName,
  input: JSON.stringify(input),
});

/** A model that answers each step with the next script. */
function scripted(...steps: Chunk[][]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream({ chunks: (steps[Math.min(i++, steps.length - 1)] ?? []) as never }) }),
  });
}
const down = () =>
  new MockLanguageModelV4({
    doStream: async () => {
      throw new Error("upstream down");
    },
  });

let business: typeof businesses.$inferSelect;
// Thursday 17 Dec 2026, 10am in Manila: the next trial slots are Saturday 19 Dec at 8am and 10am.
const now = new Date("2026-12-17T02:00:00Z");
const SAT_8AM = "2026-12-19T00:00:00.000Z";

beforeEach(async () => {
  vi.clearAllMocks();
  const { businessId } = await resetDb();
  business = (await db.select().from(businesses).where(eq(businesses.id, businessId)))[0]!;
  await syncPrompt(db, FRONT_DESK_PROMPT, readFileSync("src/lib/ai/prompts/front-desk.md", "utf8"));
});
afterAll(() => sql.end());

async function ask(textIn: string, models: Record<string, MockLanguageModelV4>, options: { source?: "web" | "eval"; conversationId?: string } = {}) {
  const conversation = await openConversation(business.id, options.conversationId, options.source ?? "web");
  const { reply } = await respond({ business, conversation, text: textIn, now, modelFor: (id) => models[id] ?? down() });
  // The browser never reads the stream here: aiStream drains it, like a visitor who closed the tab.
  return { conversation, reply: await reply };
}

describe("respond", () => {
  it("answers from a search, keeps only citations the search returned, and logs the run with its cost", async () => {
    const { conversation, reply } = await ask("When are trial classes?", {
      "x-ai/grok-4.3": scripted(
        [call("search_knowledge", { query: "trial class times" }), finish("tool-calls", 0.001)],
        [...text("Hey! Trials run Saturdays at 8am and 10am [S1]. Ask me anything [S9]."), finish("stop", 0.002)],
      ),
    });

    expect(reply.error).toBeUndefined();
    expect(reply.citations).toEqual([
      expect.objectContaining({ ref: "S1", chunkId: "00000000-0000-4000-8000-000000000001", documentTitle: "FAQ" }),
    ]);
    const saved = await db.select().from(messages).where(eq(messages.conversationId, conversation.id)).orderBy(asc(messages.createdAt));
    expect(saved.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(saved[1]!.checkResult?.passed).toBe(true);
    expect(saved[1]!.toolCalls[0]).toMatchObject({ toolName: "search_knowledge", input: { query: "trial class times" } });

    const [run] = await db.select().from(runs);
    expect(run).toMatchObject({ kind: "front_desk_chat", status: "succeeded", model: "x-ai/grok-4.3", tokensIn: 200, tokensOut: 40, costUsd: 0.003 });
    expect(saved[1]!.runId).toBe(run!.id);
  });

  it("flags a reply whose price isn't in the documents", async () => {
    const { reply } = await ask("How much is a trial?", {
      "x-ai/grok-4.3": scripted(
        [call("search_knowledge", { query: "trial price" }), finish("tool-calls")],
        [...text("Trials are ₱500 [S1]."), finish("stop")],
      ),
    });
    expect(reply.message!.checkResult).toMatchObject({ passed: false, rules: expect.arrayContaining([expect.objectContaining({ rule: "grounded_facts", passed: false })]) });
  });

  it("switches to the fallback model when the primary fails before streaming", async () => {
    const { reply } = await ask("Hi", { "anthropic/claude-haiku-5.5": scripted([...text("Hey there! How can I help?"), finish("stop")]) });

    expect(reply.message!.model).toBe("anthropic/claude-haiku-5.5");
    const [run] = await db.select().from(runs);
    expect(run).toMatchObject({ status: "succeeded", model: "anthropic/claude-haiku-5.5", payload: expect.objectContaining({ fallbackFrom: "x-ai/grok-4.3" }) });
  });

  it("marks the run failed when every model fails, and saves no reply", async () => {
    const { conversation, reply } = await ask("Hi", {});

    expect(reply.message).toBeNull();
    expect(reply.error).toMatch(/upstream down/);
    const [run] = await db.select().from(runs);
    expect(run).toMatchObject({ status: "failed" });
    const saved = await db.select().from(messages).where(eq(messages.conversationId, conversation.id));
    expect(saved.map((m) => m.role)).toEqual(["user"]);
  });

  it("is blocked while paused or over the spending cap, before any model call", async () => {
    const model = scripted([...text("never"), finish("stop")]);
    await updateSettings({ assistantPaused: true });
    await expect(ask("Hi", { "x-ai/grok-4.3": model })).rejects.toMatchObject({ reason: "paused" });

    await updateSettings({ assistantPaused: false, dailySpendCapUsd: 0 });
    await expect(ask("Hi", { "x-ai/grok-4.3": model })).rejects.toBeInstanceOf(AiBlockedError);
    expect(model.doStreamCalls).toHaveLength(0);
    expect(await db.select().from(runs)).toHaveLength(0);
  });

  it("refuses a conversation past the visitor turn cap", async () => {
    const conversation = await openConversation(business.id, undefined, "web");
    for (let i = 0; i < MAX_VISITOR_TURNS; i++) await saveMessage({ conversationId: conversation.id, role: "user", content: `q${i}` });
    await expect(ask("one more", {}, { conversationId: conversation.id })).rejects.toBeInstanceOf(TurnLimitError);
  });

  it("builds the model's history from the database only, without citation markers", async () => {
    const model = scripted([...text("Sure."), finish("stop")]);
    const conversation = await openConversation(business.id, undefined, "web");
    await saveMessage({ conversationId: conversation.id, role: "user", content: "When are trials?" });
    await saveMessage({ conversationId: conversation.id, role: "assistant", content: "Saturdays at 8am [S1]." });

    await ask("Thanks!", { "x-ai/grok-4.3": model }, { conversationId: conversation.id });

    const prompt = model.doStreamCalls[0]!.prompt;
    expect(prompt.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(JSON.stringify(prompt.slice(1))).not.toContain("[S1]"); // the system prompt's own example has one
  });

  it("books a trial, records the lead, and treats a repeat booking as one", async () => {
    const book = call("book_appointment", { slotId: SAT_8AM, name: "Ana Reyes", email: "ana@example.test" });
    const model = () =>
      scripted([call("get_free_slots", {}), finish("tool-calls")], [book, finish("tool-calls")], [{ ...book, toolCallId: "again" }, finish("tool-calls")], [...text("You're booked for Saturday 19 December, 8:00am!"), finish("stop")]);
    const { conversation, reply } = await ask("Book me Saturday 8am, Ana, ana@example.test", { "x-ai/grok-4.3": model() });

    const outputs = reply.message!.toolCalls.map((t) => t.output as { status?: string; slots?: unknown[] });
    expect(outputs[0]!.slots).toHaveLength(8); // two a week for four weeks
    expect(outputs.slice(1).map((o) => o.status)).toEqual(["booked", "already_booked"]);
    expect(reply.message!.checkResult?.passed).toBe(true); // the date came from a tool, so it's grounded

    const events = await db.select().from(calendarEvents);
    expect(events).toEqual([expect.objectContaining({ conversationId: conversation.id, attendeeEmail: "ana@example.test", startsAt: new Date(SAT_8AM) })]);
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, conversation.id));
    expect(conv).toMatchObject({ status: "lead", visitorName: "Ana Reyes", visitorEmail: "ana@example.test" });
  });

  it("refuses a full slot and a slot that isn't on the timetable", async () => {
    for (let i = 0; i < 8; i++) {
      const filler = await openConversation(business.id, undefined, "web");
      await db.insert(calendarEvents).values({ businessId: business.id, conversationId: filler.id, title: "Trial", startsAt: new Date(SAT_8AM), endsAt: new Date(SAT_8AM) });
    }
    const { reply } = await ask("Book me", {
      "x-ai/grok-4.3": scripted(
        [call("book_appointment", { slotId: SAT_8AM, name: "Ana", email: "ana@example.test" }), call("book_appointment", { slotId: "2026-12-20T03:00:00.000Z", name: "Ana", email: "ana@example.test" }, "c2"), finish("tool-calls")],
        [...text("That one's full."), finish("stop")],
      ),
    });
    // Parallel tool calls finish in either order.
    expect(reply.message!.toolCalls.map((t) => (t.output as { status: string }).status).sort()).toEqual(["full", "unknown_slot"]);
  });

  it("keeps eval bookings out of the real places, and eval handoffs off Telegram", async () => {
    for (let i = 0; i < 8; i++) {
      const filler = await openConversation(business.id, undefined, "web");
      await db.insert(calendarEvents).values({ businessId: business.id, conversationId: filler.id, title: "Trial", startsAt: new Date(SAT_8AM), endsAt: new Date(SAT_8AM) });
    }
    const { reply } = await ask("Book me and get me a person", {
      "x-ai/grok-4.3": scripted(
        [call("book_appointment", { slotId: SAT_8AM, name: "Eve", email: "eve@example.test" }), call("handoff_to_human", { summary: "Wants a person" }, "h"), finish("tool-calls")],
        [...text("Done, and the team will email you."), finish("stop")],
      ),
    }, { source: "eval" });

    const booking = reply.message!.toolCalls.find((t) => t.toolName === "book_appointment");
    expect((booking!.output as { status: string }).status).toBe("booked");
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("hands off to the owner with a Telegram notice, and records unanswered questions", async () => {
    const { conversation } = await ask("Do you have a sauna? Can someone email me? ana@example.test", {
      "x-ai/grok-4.3": scripted(
        [call("record_unanswered_question", { question: "Do you have a sauna?" }), call("handoff_to_human", { summary: "Asks about a sauna", email: "ana@example.test" }, "h"), finish("tool-calls")],
        [...text("I don't have that in our info yet. The team will email you."), finish("stop")],
      ),
    });

    expect(enqueue).toHaveBeenCalledWith("telegram.send", expect.objectContaining({ kind: "notify", text: expect.stringContaining("ana@example.test") }));
    const [conv] = await db.select().from(conversations).where(eq(conversations.id, conversation.id));
    expect(conv!.status).toBe("handoff");
    expect(await db.select().from(unansweredQuestions)).toEqual([expect.objectContaining({ question: "Do you have a sauna?", conversationId: conversation.id })]);
  });

  it("asks for an email before handing off when it has none", async () => {
    const { reply } = await ask("Get me a person", {
      "x-ai/grok-4.3": scripted([call("handoff_to_human", { summary: "Wants a person" }), finish("tool-calls")], [...text("What's your email?"), finish("stop")]),
    });
    expect(reply.message!.toolCalls[0]!.output).toMatchObject({ handedOff: false });
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe("stripRefs", () => {
  it("removes citation markers and the space before punctuation", () => {
    expect(stripRefs("Trials run at 8am [S1]. Prices vary [S2, S3]!")).toBe("Trials run at 8am. Prices vary!");
  });
});
