import { and, asc, sql as dsql, eq } from "drizzle-orm";
import { env } from "@/env";
import { db } from "@/lib/db/client";
import { conversations, messages, unansweredQuestions } from "@/lib/db/schema";
import { enqueue, QUEUES } from "@/lib/queue";
import type { Source } from "./bookings";

export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;

/** Visitor turns per conversation: protects the paid API (no per-visitor limits, BUILD_PLAN §2). */
export const MAX_VISITOR_TURNS = 30;
export const MAX_MESSAGE_CHARS = 2000;

/** The conversation if it belongs to this business, else a new one. A stale or foreign id never errors. */
export async function openConversation(businessId: string, conversationId: string | undefined, source: Source): Promise<Conversation> {
  if (conversationId) {
    const [existing] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.businessId, businessId), eq(conversations.source, source)));
    if (existing) return existing;
  }
  const [created] = await db.insert(conversations).values({ businessId, source }).returning();
  return created!;
}

export const history = (conversationId: string): Promise<Message[]> =>
  db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.createdAt));

export async function saveMessage(values: typeof messages.$inferInsert): Promise<Message> {
  const [row] = await db.insert(messages).values(values).returning();
  return row!;
}

/** Contact details on the conversation; an open conversation becomes a lead. Handoff stays handoff. */
export async function captureLead(conversation: Pick<Conversation, "id">, lead: { name: string; email: string; interest?: string }) {
  await db
    .update(conversations)
    .set({
      visitorName: lead.name,
      visitorEmail: lead.email,
      ...(lead.interest && { interest: lead.interest }),
      status: dsql`case when ${conversations.status} = 'open' then 'lead'::conversation_status else ${conversations.status} end`,
    })
    .where(eq(conversations.id, conversation.id));
}

export async function recordUnanswered(input: { businessId: string; conversationId: string; question: string }) {
  await db.insert(unansweredQuestions).values(input);
}

/**
 * Hands the conversation to the owner: marks it, and (for real chats only) queues a Telegram notice with the
 * visitor's contact details. The owner replies by email (Phase 6 plan, "Decided without asking").
 */
export async function handOff(input: {
  conversation: Pick<Conversation, "id" | "source">;
  businessName: string;
  name?: string;
  email: string;
  summary: string;
}) {
  await db
    .update(conversations)
    .set({ status: "handoff", visitorEmail: input.email, ...(input.name && { visitorName: input.name }) })
    .where(eq(conversations.id, input.conversation.id));
  if (input.conversation.source === "eval") return;
  await enqueue(QUEUES.telegramSend, {
    kind: "notify",
    text: [
      `🙋 ${input.businessName} front desk: a visitor wants a person.`,
      `${input.name ?? "Visitor"} <${input.email}>`,
      input.summary,
      new URL(`/conversations/${input.conversation.id}`, env.APP_BASE_URL).toString(),
    ].join("\n"),
  });
}
