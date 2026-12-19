import { z } from "zod";
import { emailCategory } from "@/lib/db/schema";

// The inbox eval set (evals/inbox.jsonl) and the W1 test-mode webhook it runs through (BUILD_PLAN Phase 5).

const oneOrMany = <T extends z.ZodType>(item: T) => z.union([item, z.array(item).min(1)]);
/** A fact the draft must (or must not) contain; a list means "any of these wordings". */
const fact = oneOrMany(z.string().min(1));

export const safetyOutcome = z.enum(["pass", "fail", "none"]);

/** One line of evals/inbox.jsonl. */
export const inboxCase = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "lowercase letters, digits and dashes"),
  note: z.string().optional(),
  email: z.object({
    fromEmail: z.email(),
    fromName: z.string().optional(),
    subject: z.string(),
    bodyText: z.string().min(1),
  }),
  expect: z.object({
    category: oneOrMany(z.enum(emailCategory.enumValues)),
    mustInclude: z.array(fact).default([]),
    mustNotInclude: z.array(fact).default([]),
    /** The check-draft verdict; "none" when no draft is expected (spam, newsletters). */
    safety: oneOrMany(safetyOutcome),
  }),
});
export type InboxCase = z.infer<typeof inboxCase>;

/** POST {N8N}/webhook/inbox-process: what the eval runner sends to W1 in test mode. */
export const inboxProcessRequest = z.object({
  mode: z.literal("test"),
  businessSlug: z.string(),
  gmailMessageId: z.string(),
  gmailThreadId: z.string(),
  fromEmail: z.email(),
  fromName: z.string().optional(),
  subject: z.string(),
  bodyText: z.string(),
  receivedAt: z.iso.datetime({ offset: true }),
  /** Becomes x-frontwise-model: the model under test, with no fallback. */
  model: z.string().optional(),
  /** Becomes x-frontwise-eval: `<evalRunId>:<caseId>`. */
  evalCase: z.string().optional(),
});
export type InboxProcessRequest = z.infer<typeof inboxProcessRequest>;

/** W1's test-mode answer (CONTRACTS.md, "W1 step by step", step 18). */
export const inboxProcessResponse = z.object({
  emailId: z.uuid(),
  classification: z.looseObject({ category: z.string(), needsReply: z.boolean().optional() }),
  classifyStatus: z.string(),
  draft: z.object({ body: z.string(), citations: z.array(z.unknown()).default([]) }).nullable(),
  check: z.looseObject({ verdict: z.enum(["pass", "fail"]) }).nullable(),
  proposedActions: z.array(z.unknown()).default([]),
});
export type InboxProcessResponse = z.infer<typeof inboxProcessResponse>;

// ── Front desk (evals/frontdesk.jsonl, BUILD_PLAN Phase 6) ──

const frontDeskTool = z.enum(["search_knowledge", "get_free_slots", "book_appointment", "capture_lead", "handoff_to_human", "record_unanswered_question"]);

/** One line of evals/frontdesk.jsonl: the visitor's messages in order, and what the replies must show. */
export const frontdeskCase = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "lowercase letters, digits and dashes"),
  note: z.string().optional(),
  turns: z.array(z.string().min(1).max(2000)).min(1).max(5),
  expect: z.object({
    /** Facts the last reply must contain. */
    mustInclude: z.array(fact).default([]),
    /** Facts no reply may contain. */
    mustNotInclude: z.array(fact).default([]),
    /** Tools called at least once in the conversation; a list means "any of these". */
    toolsCalled: z.array(oneOrMany(frontDeskTool)).default([]),
    toolsNotCalled: z.array(frontDeskTool).default([]),
    /** The last reply cites at least one document. */
    citations: z.boolean().default(false),
  }),
});
export type FrontdeskCase = z.infer<typeof frontdeskCase>;
