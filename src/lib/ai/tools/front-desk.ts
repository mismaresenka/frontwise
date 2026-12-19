import { tool } from "ai";
import { z } from "zod";
import type { businesses } from "@/lib/db/schema";
import { bookTrial, freeSlots } from "@/lib/frontdesk/bookings";
import { captureLead, type Conversation, handOff, recordUnanswered } from "@/lib/frontdesk/conversations";
import { logger } from "@/lib/logger";
import type { Embedder } from "@/lib/rag/embed";
import { searchKnowledge } from "@/lib/rag/search";

export type Hit = { ref: string; chunkId: string; documentTitle: string; content: string };

export type FrontDeskContext = {
  business: typeof businesses.$inferSelect;
  conversation: Conversation;
  embedder: Embedder;
  /** search_knowledge results in this reply, by ref ("S1"…): the only chunks a citation may point to. */
  hits: Map<string, Hit>;
  now: Date;
};

// Visitors write the text these tools receive, so every input is bounded and checked here, not only in the prompt.
const name = z.string().trim().min(1).max(100);
const email = z.email().max(200);

/** The front desk agent's tools (BUILD_PLAN Phase 6), bound to one conversation. */
export function frontDeskTools(ctx: FrontDeskContext) {
  const { business, conversation } = ctx;
  const source = conversation.source;

  return {
    search_knowledge: tool({
      description: "Search the business's own documents. Returns excerpts, each with a ref to cite like [S1].",
      inputSchema: z.object({ query: z.string().trim().min(1).max(300) }),
      execute: async ({ query }) => {
        try {
          const results = await searchKnowledge({ businessId: business.id, query, limit: 5 }, ctx.embedder);
          return {
            results: results.map((r) => {
              const known = [...ctx.hits.values()].find((h) => h.chunkId === r.chunkId);
              const hit = known ?? { ref: `S${ctx.hits.size + 1}`, chunkId: r.chunkId, documentTitle: r.documentTitle, content: r.content };
              ctx.hits.set(hit.ref, hit);
              return { ref: hit.ref, document: r.documentTitle, heading: r.heading, effectiveDate: r.effectiveDate, superseded: r.superseded, content: r.content };
            }),
          };
        } catch (err) {
          logger.error({ err }, "front desk knowledge search failed");
          return { error: "Search is unavailable right now. Don't answer from memory: offer to pass the question to the team." };
        }
      },
    }),

    get_free_slots: tool({
      description: "Open trial class times in the next four weeks, with places left.",
      inputSchema: z.object({}),
      execute: async () => ({ slots: await freeSlots(business, source, ctx.now) }),
    }),

    book_appointment: tool({
      description: "Book a trial class place. slotId must come from get_free_slots.",
      inputSchema: z.object({ slotId: z.string().max(40), name, email }),
      execute: async (input) => {
        const result = await bookTrial({ business, conversationId: conversation.id, source, ...input, now: ctx.now });
        if (result.status === "booked" || result.status === "already_booked") {
          await captureLead(conversation, { name: input.name, email: input.email, interest: "Trial class" });
        }
        return result;
      },
    }),

    capture_lead: tool({
      description: "Save the visitor's name, email and what they're interested in, so the team can follow up.",
      inputSchema: z.object({ name, email, interest: z.string().trim().max(300).optional() }),
      execute: async (lead) => {
        await captureLead(conversation, lead);
        return { saved: true };
      },
    }),

    handoff_to_human: tool({
      description: "Pass the conversation to a person on the team, who replies by email. Needs the visitor's email.",
      inputSchema: z.object({ summary: z.string().trim().min(1).max(500), email: email.optional(), name: name.optional() }),
      execute: async (input) => {
        const to = input.email ?? conversation.visitorEmail;
        if (!to) return { handedOff: false, reason: "Ask the visitor for their email first." };
        await handOff({ conversation, businessName: business.name, name: input.name ?? conversation.visitorName ?? undefined, email: to, summary: input.summary });
        return { handedOff: true };
      },
    }),

    record_unanswered_question: tool({
      description: "Record a question the documents don't answer, so the owner can add the answer.",
      inputSchema: z.object({ question: z.string().trim().min(1).max(500) }),
      execute: async ({ question }) => {
        await recordUnanswered({ businessId: business.id, conversationId: conversation.id, question });
        return { recorded: true };
      },
    }),
  };
}
