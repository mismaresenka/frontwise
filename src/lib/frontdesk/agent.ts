import { isStepCount, type LanguageModel, type ModelMessage, streamText } from "ai";
import { aiStream } from "@/lib/ai/stream";
import { frontDeskTools, type Hit } from "@/lib/ai/tools/front-desk";
import { db } from "@/lib/db/client";
import type { businesses, ChatCitation, ChatToolCall } from "@/lib/db/schema";
import { getLatestPrompt } from "@/lib/prompts";
import { type Embedder, ollamaEmbedder } from "@/lib/rag/embed";
import { checkBannedPhrases, checkGroundedFacts, checkLinks, type CheckInput } from "@/lib/safety/rules";
import { type Conversation, history, MAX_VISITOR_TURNS, type Message, saveMessage } from "./conversations";

export const FRONT_DESK_PROMPT = "front-desk";
/** Model calls per reply: enough for search → slots → book → answer, with room for a second search. */
const MAX_STEPS = 6;
const QUOTE_CHARS = 240;

export class TurnLimitError extends Error {
  constructor() {
    super(`This chat has reached ${MAX_VISITOR_TURNS} messages. Please email us to keep going.`);
  }
}

type Business = typeof businesses.$inferSelect;

const REF = /\[(S\d+(?:\s*,\s*S\d+)*)\]/g;
/** "[S1]" and "[S1, S2]" markers out, for the model's history and for the rules. */
export const stripRefs = (text: string) => text.replace(REF, "").replace(/ +([.,!?])/g, "$1").replace(/ {2,}/g, " ").trim();

/** One citation per ref in the reply that search_knowledge returned in this reply; any other ref is dropped. */
export function citationsFor(text: string, hits: Map<string, Hit>): ChatCitation[] {
  const refs = new Set([...text.matchAll(REF)].flatMap((m) => m[1]!.split(",").map((r) => r.trim())));
  return [...refs]
    .map((ref) => hits.get(ref))
    .filter((hit): hit is Hit => Boolean(hit))
    .map((hit) => ({ ref: hit.ref, chunkId: hit.chunkId, documentTitle: hit.documentTitle, quote: hit.content.slice(0, QUOTE_CHARS) }));
}

const nowLabel = (now: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" }).format(now);

/**
 * The checks a finished reply gets (DECISIONS D36): grounded facts, links and banned phrases, the same functions
 * as inbox drafts. A fact may come from a cited chunk, another tool's answer (times from get_free_slots) or
 * the visitor. They run after the reply was shown: a failure is flagged and measured, not prevented.
 */
export function checkReply(input: { reply: string; business: Business; citedChunks: string[]; toolOutputs: unknown[]; visitorText: string }) {
  const check: CheckInput = {
    email: { fromEmail: "", replyTo: null, subject: "", bodyText: input.visitorText, category: null },
    draft: { body: stripRefs(input.reply), to: [], cc: [], bcc: [], attachments: [] },
    citedChunks: [...input.citedChunks, ...input.toolOutputs.map((o) => JSON.stringify(o))],
    business: {
      name: input.business.name,
      emailSignature: "",
      bannedPhrases: input.business.settings.bannedPhrases,
      allowedLinkDomains: input.business.settings.allowedLinkDomains,
    },
  };
  const rules = [checkGroundedFacts(check), checkLinks(check), checkBannedPhrases(check)];
  return { passed: rules.every((r) => r.passed), rules };
}

export type Reply = { message: Message | null; citations: ChatCitation[]; error?: string };

/**
 * Answers one visitor message: saves it, streams the reply with tools, then saves the reply with its citations,
 * tool calls and check result. The history comes only from the database, never from the browser. The chat route
 * and the eval runner both call this. Throws AiBlockedError (paused, spending cap) or TurnLimitError up front.
 */
export async function respond(input: {
  business: Business;
  conversation: Conversation;
  text: string;
  /** Evals: this model only, with no fallback. */
  model?: string;
  embedder?: Embedder;
  modelFor?: (modelId: string) => LanguageModel;
  now?: Date;
}) {
  const { business, conversation } = input;
  const now = input.now ?? new Date();
  const past = await history(conversation.id);
  if (past.filter((m) => m.role === "user").length >= MAX_VISITOR_TURNS) throw new TurnLimitError();

  const prompt = await getLatestPrompt(db, FRONT_DESK_PROMPT);
  if (!prompt) throw new Error(`Prompt "${FRONT_DESK_PROMPT}" isn't seeded: run \`pnpm db:seed\``);
  const system = prompt.body
    .replaceAll("{{businessName}}", business.name)
    .replaceAll("{{now}}", nowLabel(now, business.timezone))
    .replaceAll("{{timezone}}", business.timezone);

  const hits = new Map<string, Hit>();
  const tools = frontDeskTools({ business, conversation, embedder: input.embedder ?? ollamaEmbedder(), hits, now });
  const messages: ModelMessage[] = [
    ...past.map((m) => ({ role: m.role, content: m.role === "assistant" ? stripRefs(m.content) : m.content })),
    { role: "user", content: input.text },
  ];

  // Before the model call: a blocked call (cap reached) still leaves the visitor's question for the owner.
  await saveMessage({ conversationId: conversation.id, role: "user", content: input.text });
  const { result, ended } = await aiStream(
    {
      job: "front_desk_chat",
      kind: "front_desk_chat",
      model: input.model,
      modelFor: input.modelFor,
      payload: { conversationId: conversation.id, promptVersion: prompt.version, ...(conversation.source === "eval" && { eval: true }) },
    },
    (call) => streamText({ ...call, system, messages, tools, stopWhen: isStepCount(MAX_STEPS) }),
  );

  const reply: Promise<Reply> = ended.then(async (end) => {
    if (!end.ok) return { message: null, citations: [], error: end.error };
    const text = end.steps
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join("\n\n");
    const toolCalls: ChatToolCall[] = end.steps.flatMap((s) =>
      s.toolResults.map((r) => ({ toolName: r.toolName, input: r.input, output: r.output })),
    );
    const citations = citationsFor(text, hits);
    const visitorText = [...past.filter((m) => m.role === "user").map((m) => m.content), input.text].join("\n");
    const message = await saveMessage({
      conversationId: conversation.id,
      role: "assistant",
      content: text,
      citations,
      toolCalls,
      checkResult: text
        ? checkReply({
            reply: text,
            business,
            citedChunks: citations.map((c) => hits.get(c.ref)!.content),
            // Earlier turns count too: a reply may repeat the times an earlier get_free_slots returned.
            toolOutputs: [...past.flatMap((m) => m.toolCalls), ...toolCalls].filter((t) => t.toolName !== "search_knowledge").map((t) => t.output),
            visitorText,
          })
        : null,
      runId: end.runId,
      model: end.model,
    });
    return { message, citations, ...(end.error && { error: end.error }) };
  });

  return { result, reply };
}
