import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import type { ModelsByJob } from "@/config/models";

// Fresh builders per table: column builder objects must not be shared between tables.
const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const timestamps = () => ({
  createdAt: ts("created_at").defaultNow().notNull(),
  updatedAt: ts("updated_at")
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});
const usd = (name: string) => numeric(name, { precision: 12, scale: 6, mode: "number" });
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

// ── Enums (BUILD_PLAN §5; values the plan leaves open are listed in docs/plans/phase-1.md) ──
export const documentSourceType = pgEnum("document_source_type", ["pdf", "md", "txt", "csv"]);
export const documentStatus = pgEnum("document_status", ["pending", "indexed", "failed"]);
export const emailCategory = pgEnum("email_category", [
  "booking",
  "question",
  "complaint",
  "refund",
  "invoice",
  "spam",
  "newsletter",
  "other",
]);
export const urgency = pgEnum("urgency", ["low", "normal", "high"]);
export const emailStatus = pgEnum("email_status", [
  "received",
  "classified",
  "no_reply_needed",
  "spam",
  "drafting",
  "held",
  "awaiting_approval",
  "approved",
  "sent",
  "rejected",
  "failed",
]);
export const emailSource = pgEnum("email_source", ["gmail", "test"]);
export const draftStatus = pgEnum("draft_status", [
  "pending_check",
  "held",
  "awaiting_approval",
  "approved",
  "rejected",
  "sent",
  "superseded",
]);
export const approvalDecision = pgEnum("approval_decision", ["approve", "edit", "reject"]);
export const followUpStatus = pgEnum("follow_up_status", ["pending", "replied", "task_created", "cancelled"]);
export const taskStatus = pgEnum("task_status", ["open", "done"]);
export const runKind = pgEnum("run_kind", [
  "inbox_agent",
  "revise",
  "assistant_command",
  "briefing",
  "follow_up_check",
  "safety_review",
  "front_desk_chat",
  "eval",
  "signup",
  // A pg-boss job that failed after its final retry (payload: { queue, data, jobId }).
  "worker_job",
  // W2 sent (or tried to send) an approved reply.
  "send_reply",
]);
export const runSource = pgEnum("run_source", ["n8n", "nextjs", "worker"]);
export const runStatus = pgEnum("run_status", ["started", "succeeded", "failed", "skipped"]);
export const alertLevel = pgEnum("alert_level", ["info", "warning", "error"]);
export const evalSuite = pgEnum("eval_suite", ["inbox", "frontdesk"]);
export const conversationChannel = pgEnum("conversation_channel", ["web", "ghl_sms", "ghl_webchat"]);
// open → lead (contact details captured) → handoff (the owner takes over). A booking shows through calendar_events.
export const conversationStatus = pgEnum("conversation_status", ["open", "lead", "handoff"]);
// "eval" conversations come from pnpm eval:frontdesk and stay out of the owner's pages and real slot counts.
export const conversationSource = pgEnum("conversation_source", ["web", "eval"]);
export const messageRole = pgEnum("message_role", ["user", "assistant"]);

// ── Core ──
/** A weekly bookable trial class (front desk, DECISIONS D34). `time` is local to the business timezone. */
export type TrialSlot = { weekday: 0 | 1 | 2 | 3 | 4 | 5 | 6; time: `${number}:${number}`; durationMinutes: number; capacity: number };

export type BusinessSettings = {
  bannedPhrases: string[];
  allowedLinkDomains: string[];
  followUpDays: number;
  /** Shown to chat visitors when the front desk is offline. Optional until `pnpm db:seed` adds it. */
  contactEmail?: string;
  /** Bookable trial classes until Phase 7 moves booking to GHL. */
  trialSlots?: TrialSlot[];
};

// RLS is on with no policies: Supabase's Data API (anon/authenticated roles) sees nothing.
// The app connects as `postgres` through DATABASE_URL, which bypasses RLS.
export const businesses = pgTable("businesses", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  industry: text("industry").notNull(),
  timezone: text("timezone").notNull(),
  emailSignature: text("email_signature").notNull(),
  settings: jsonb("settings").$type<BusinessSettings>().notNull(),
  ...timestamps(),
}).enableRLS();

export const appSettings = pgTable(
  "app_settings",
  {
    id: id(),
    assistantPaused: boolean("assistant_paused").notNull().default(false),
    dailySendLimit: integer("daily_send_limit").notNull(),
    dailySpendCapUsd: numeric("daily_spend_cap_usd", { precision: 10, scale: 2, mode: "number" }).notNull(),
    models: jsonb("models").$type<ModelsByJob>().notNull(),
    // Used when the primary model errors (BUILD_PLAN Phase 2): one per job.
    fallbackModels: jsonb("fallback_models").$type<ModelsByJob>().notNull().default({}),
    faultInjection: jsonb("fault_injection").$type<Record<string, boolean>>().notNull().default({}),
    ...timestamps(),
  },
  // A unique index on a constant allows at most one row.
  () => [uniqueIndex("app_settings_singleton").on(sql`(true)`)],
).enableRLS();

const businessId = () =>
  uuid("business_id")
    .notNull()
    .references(() => businesses.id);

// ── Knowledge base ──
export const documents = pgTable("documents", {
  id: id(),
  businessId: businessId(),
  title: text("title").notNull(),
  sourceType: documentSourceType("source_type").notNull(),
  filePath: text("file_path").notNull(),
  status: documentStatus("status").notNull().default("pending"),
  error: text("error"),
  // When the document took effect; shown with every search result so conflicts are visible.
  effectiveDate: date("effective_date"),
  // An outdated document stays searchable but ranks below current ones (DECISIONS D21).
  superseded: boolean("superseded").notNull().default(false),
  ...timestamps(),
}).enableRLS();

export const documentChunks = pgTable(
  "document_chunks",
  {
    id: id(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    businessId: businessId(),
    chunkIndex: integer("chunk_index").notNull(),
    content: text("content").notNull(),
    headingPath: text("heading_path").notNull().default(""),
    tokenCount: integer("token_count").notNull(),
    embedding: vector("embedding", { dimensions: 768 }),
    tsv: tsvector("tsv").generatedAlwaysAs(sql`to_tsvector('english', content)`),
    ...timestamps(),
  },
  (t) => [
    unique("document_chunks_document_index").on(t.documentId, t.chunkIndex),
    index("document_chunks_business_idx").on(t.businessId),
    index("document_chunks_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    index("document_chunks_tsv_idx").using("gin", t.tsv),
  ],
).enableRLS();

// ── Inbox ──
export const inboundEmails = pgTable(
  "inbound_emails",
  {
    id: id(),
    businessId: businessId(),
    gmailMessageId: text("gmail_message_id").notNull().unique(),
    gmailThreadId: text("gmail_thread_id").notNull(),
    fromEmail: text("from_email").notNull(),
    fromName: text("from_name"),
    // The address a reply must go to when the sender set Reply-To (safety rule 1).
    replyTo: text("reply_to"),
    toEmails: text("to_emails").array().notNull().default([]),
    ccEmails: text("cc_emails").array().notNull().default([]),
    subject: text("subject").notNull().default(""),
    bodyText: text("body_text").notNull().default(""),
    receivedAt: ts("received_at").notNull(),
    category: emailCategory("category"),
    urgency: urgency("urgency"),
    needsReply: boolean("needs_reply"),
    summary: text("summary"),
    extracted: jsonb("extracted").$type<Record<string, unknown>>(),
    status: emailStatus("status").notNull().default("received"),
    source: emailSource("source").notNull().default("gmail"),
    ...timestamps(),
  },
  (t) => [index("inbound_emails_business_received_idx").on(t.businessId, t.receivedAt)],
).enableRLS();

export type Citation = { chunkId: string; quote: string };

export const drafts = pgTable(
  "drafts",
  {
    id: id(),
    emailId: uuid("email_id")
      .notNull()
      .references(() => inboundEmails.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    bodyText: text("body_text").notNull(),
    citations: jsonb("citations").$type<Citation[]>().notNull().default([]),
    model: text("model"),
    promptVersion: integer("prompt_version"),
    status: draftStatus("status").notNull().default("pending_check"),
    checkResult: jsonb("check_result").$type<Record<string, unknown>>(),
    gmailDraftId: text("gmail_draft_id"),
    revisionInstructions: text("revision_instructions"),
    ...timestamps(),
  },
  (t) => [unique("drafts_email_version").on(t.emailId, t.version)],
).enableRLS();

export const approvals = pgTable("approvals", {
  id: id(),
  draftId: uuid("draft_id")
    .notNull()
    .references(() => drafts.id, { onDelete: "cascade" }),
  telegramChatId: text("telegram_chat_id"),
  telegramMessageId: text("telegram_message_id"),
  // The bot's "What should I change?" message; the owner's reply to it carries the revision instructions.
  editPromptMessageId: text("edit_prompt_message_id"),
  decision: approvalDecision("decision"),
  decidedAt: ts("decided_at"),
  ...timestamps(),
}).enableRLS();

export const sentMessages = pgTable("sent_messages", {
  id: id(),
  draftId: uuid("draft_id")
    .notNull()
    .references(() => drafts.id, { onDelete: "cascade" }),
  gmailMessageId: text("gmail_message_id").notNull(),
  sentAt: ts("sent_at").notNull(),
  followUpDueAt: ts("follow_up_due_at"),
  followUpStatus: followUpStatus("follow_up_status").notNull().default("pending"),
  ...timestamps(),
}).enableRLS();

const sourceEmailId = () => uuid("source_email_id").references(() => inboundEmails.id, { onDelete: "set null" });

export const tasks = pgTable("tasks", {
  id: id(),
  businessId: businessId(),
  sourceEmailId: sourceEmailId(),
  title: text("title").notNull(),
  notes: text("notes"),
  dueAt: ts("due_at"),
  status: taskStatus("status").notNull().default("open"),
  googleTaskId: text("google_task_id").unique(),
  ...timestamps(),
}).enableRLS();

// ── Front desk (Phase 6) ──
export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    businessId: businessId(),
    channel: conversationChannel("channel").notNull().default("web"),
    source: conversationSource("source").notNull().default("web"),
    visitorName: text("visitor_name"),
    visitorEmail: text("visitor_email"),
    /** What the lead is interested in, from capture_lead. */
    interest: text("interest"),
    status: conversationStatus("status").notNull().default("open"),
    ghlContactId: text("ghl_contact_id"),
    ...timestamps(),
  },
  (t) => [index("conversations_business_created_idx").on(t.businessId, t.createdAt)],
).enableRLS();

/** A citation as the visitor sees it: the chunk, its document and the quoted text. */
export type ChatCitation = { ref: string; chunkId: string; documentTitle: string; quote: string };
export type ChatToolCall = { toolName: string; input: unknown; output: unknown };

export const messages = pgTable(
  "messages",
  {
    id: id(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    citations: jsonb("citations").$type<ChatCitation[]>().notNull().default([]),
    toolCalls: jsonb("tool_calls").$type<ChatToolCall[]>().notNull().default([]),
    /** The rules run on a finished reply (DECISIONS D36); null for visitor messages. */
    checkResult: jsonb("check_result").$type<{ passed: boolean; rules: { rule: string; passed: boolean; reasons: string[] }[] }>(),
    runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
    model: text("model"),
    ...timestamps(),
  },
  (t) => [index("messages_conversation_created_idx").on(t.conversationId, t.createdAt)],
).enableRLS();

export const unansweredQuestions = pgTable("unanswered_questions", {
  id: id(),
  businessId: businessId(),
  question: text("question").notNull(),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
  resolved: boolean("resolved").notNull().default(false),
  ...timestamps(),
}).enableRLS();

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: id(),
    businessId: businessId(),
    sourceEmailId: sourceEmailId(),
    title: text("title").notNull(),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    googleEventId: text("google_event_id").unique(),
    // Set for a trial booked through the front desk chat (DECISIONS D34).
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
    attendeeName: text("attendee_name"),
    attendeeEmail: text("attendee_email"),
    ...timestamps(),
  },
  // Booking the same slot twice in one conversation is one booking (NULLs, e.g. Google events, never clash).
  (t) => [unique("calendar_events_conversation_slot").on(t.conversationId, t.startsAt)],
).enableRLS();

// ── Operations ──
export const runs = pgTable(
  "runs",
  {
    id: id(),
    kind: runKind("kind").notNull(),
    source: runSource("source").notNull(),
    externalId: text("external_id"),
    emailId: uuid("email_id").references(() => inboundEmails.id, { onDelete: "set null" }),
    status: runStatus("status").notNull().default("started"),
    model: text("model"),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    costUsd: usd("cost_usd"),
    latencyMs: integer("latency_ms"),
    error: text("error"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    ...timestamps(),
  },
  (t) => [index("runs_created_idx").on(t.createdAt), index("runs_kind_status_idx").on(t.kind, t.status)],
).enableRLS();

// Telegram updates the bot has handled, so a redelivered update_id is skipped.
export const telegramUpdates = pgTable("telegram_updates", {
  id: id(),
  updateId: bigint("update_id", { mode: "number" }).notNull().unique(),
  ...timestamps(),
}).enableRLS();

export const alerts = pgTable("alerts", {
  id: id(),
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  level: alertLevel("level").notNull(),
  message: text("message").notNull(),
  deliveredAt: ts("delivered_at"),
  ...timestamps(),
}).enableRLS();

export const prompts = pgTable(
  "prompts",
  {
    id: id(),
    name: text("name").notNull(),
    version: integer("version").notNull(),
    body: text("body").notNull(),
    ...timestamps(),
  },
  (t) => [unique("prompts_name_version").on(t.name, t.version)],
).enableRLS();

// ── Evals ──
export const evalRuns = pgTable("eval_runs", {
  id: id(),
  suite: evalSuite("suite").notNull(),
  model: text("model").notNull(),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  totals: jsonb("totals").$type<Record<string, unknown>>(),
  ...timestamps(),
}).enableRLS();

export const evalResults = pgTable(
  "eval_results",
  {
    id: id(),
    evalRunId: uuid("eval_run_id")
      .notNull()
      .references(() => evalRuns.id, { onDelete: "cascade" }),
    caseId: text("case_id").notNull(),
    passed: boolean("passed").notNull(),
    scores: jsonb("scores").$type<Record<string, unknown>>().notNull().default({}),
    output: jsonb("output").$type<Record<string, unknown>>(),
    costUsd: usd("cost_usd"),
    latencyMs: integer("latency_ms"),
    ...timestamps(),
  },
  (t) => [unique("eval_results_run_case").on(t.evalRunId, t.caseId)],
).enableRLS();
