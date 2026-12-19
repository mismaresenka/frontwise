import { createUIMessageStream, createUIMessageStreamResponse, toUIMessageStream } from "ai";
import { and, asc, eq } from "drizzle-orm";
import { AiBlockedError } from "@/lib/ai/call";
import { type ChatErrorBody, type ChatHistoryResponse, chatHistoryQuery, chatRequest, type ChatUIMessage } from "@/lib/contracts/chat";
import { db } from "@/lib/db/client";
import { businesses, conversations, messages } from "@/lib/db/schema";
import { respond, TurnLimitError } from "@/lib/frontdesk/agent";
import { openConversation } from "@/lib/frontdesk/conversations";
import { logger } from "@/lib/logger";
import { getSettings } from "@/lib/settings";

// Public: no login, no secret (src/proxy.ts skips it). Every input is validated; the history comes from the
// database, so a visitor can't slip in system or tool messages.

const FORWARDED = new Set(["text-start", "text-delta", "text-end", "start-step", "finish-step", "error"]);

const fail = (status: number, code: string, message: string, extra: Partial<ChatErrorBody> = {}) =>
  Response.json({ error: { code, message }, ...extra } satisfies ChatErrorBody, { status });

const businessBySlug = async (slug: string) => (await db.select().from(businesses).where(eq(businesses.slug, slug)))[0];

/** The offline answer (DECISIONS D35): paused → 423, spending cap → 503. Nothing is called or booked. */
const offline = (reason: "paused" | "spend_cap", contactEmail: string | null) =>
  fail(reason === "paused" ? 423 : 503, reason, "The chat is offline right now.", { offline: { reason, contactEmail } });

export async function POST(request: Request) {
  const parsed = chatRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, "invalid_request", "Send { slug, message } with a message of up to 2,000 characters.");
  const { slug, conversationId, message } = parsed.data;

  const business = await businessBySlug(slug);
  if (!business) return fail(404, "unknown_business", "No such business.");
  const contactEmail = business.settings.contactEmail ?? null;
  if ((await getSettings()).assistantPaused) return offline("paused", contactEmail);

  const conversation = await openConversation(business.id, conversationId, "web");
  let started: Awaited<ReturnType<typeof respond>>;
  try {
    started = await respond({ business, conversation, text: message });
  } catch (err) {
    if (err instanceof AiBlockedError && err.reason !== "no_allowed_model") return offline(err.reason, contactEmail);
    if (err instanceof TurnLimitError) return fail(429, "turn_limit", err.message);
    throw err;
  }

  const stream = createUIMessageStream<ChatUIMessage>({
    async execute({ writer }) {
      writer.write({ type: "start" });
      writer.write({ type: "data-conversation", data: { conversationId: conversation.id }, transient: true });
      // Copied chunk by chunk (not merged), so the citations below come after the whole reply. Only text and
      // errors reach the browser: tool calls and their results stay on the server.
      const reply = toUIMessageStream({ stream: started.result.stream, sendStart: false, sendFinish: false });
      const reader = reply.getReader();
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        if (FORWARDED.has(next.value.type)) writer.write(next.value as never);
      }
      const { citations, error } = await started.reply;
      if (error) logger.warn({ conversationId: conversation.id, error }, "front desk reply failed");
      writer.write({ type: "data-citations", data: citations.map(({ ref, documentTitle, quote }) => ({ ref, documentTitle, quote })) });
      writer.write({ type: "finish" });
    },
    onError: (err) => {
      logger.error({ err, conversationId: conversation.id }, "front desk stream failed");
      return "Sorry, something went wrong. Please try again, or email us.";
    },
  });
  return createUIMessageStreamResponse({ stream });
}

/** The saved conversation, to restore the chat after a reload. Only for the business it belongs to. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const parsed = chatHistoryQuery.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return fail(400, "invalid_request", "Send slug and conversationId.");
  const business = await businessBySlug(parsed.data.slug);
  if (!business) return fail(404, "unknown_business", "No such business.");

  const rows = await db
    .select({ id: messages.id, role: messages.role, content: messages.content, citations: messages.citations })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(conversations.id, parsed.data.conversationId), eq(conversations.businessId, business.id), eq(conversations.source, "web")))
    .orderBy(asc(messages.createdAt));
  return Response.json({
    conversationId: parsed.data.conversationId,
    messages: rows.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.content,
      citations: m.citations.map(({ ref, documentTitle, quote }) => ({ ref, documentTitle, quote })),
    })),
  } satisfies ChatHistoryResponse);
}
