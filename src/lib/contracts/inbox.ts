import { z } from "zod";
import { emailCategory, followUpStatus, taskStatus, urgency } from "@/lib/db/schema";
import { reviewIssue } from "@/lib/safety/review";

const citation = z.object({ chunkId: z.uuid(), quote: z.string() });
const isoDate = z.iso.datetime({ offset: true });

/** PATCH /api/internal/emails/:id: the agent's classification (W1). */
export const classifyEmailRequest = z.object({
  category: z.enum(emailCategory.enumValues),
  urgency: z.enum(urgency.enumValues),
  needsReply: z.boolean(),
  summary: z.string().max(500),
  extracted: z.record(z.string(), z.unknown()).default({}),
  confidence: z.number().min(0).max(1).optional(),
});
export const classifyEmailResponse = z.object({
  ok: z.literal(true),
  /** spam, no_reply_needed, or drafting (a reply is needed). */
  status: z.enum(["spam", "no_reply_needed", "drafting"]),
});

/** POST /api/internal/tools/check-draft: runs every safety rule and the model review, and records the draft. */
export const checkDraftRequest = z.object({
  emailId: z.uuid(),
  body: z.string().min(1).max(20_000),
  citations: z.array(citation).default([]),
  /**
   * The model that wrote the draft (the reviewer must be another provider). Optional: when n8n drafts through
   * the AI proxy, the model the proxy used for this email is taken from its run.
   */
  model: z.string().min(1).optional(),
  promptVersion: z.int().positive().optional(),
  /** Set when W3 revises a draft. */
  revisionInstructions: z.string().optional(),
  to: z.array(z.email()).min(1),
  cc: z.array(z.email()).default([]),
  bcc: z.array(z.email()).default([]),
  attachments: z.array(z.string()).default([]),
});
export type CheckDraftRequest = z.input<typeof checkDraftRequest>;

export const ruleResult = z.object({
  rule: z.enum(["recipient", "attachments", "grounded_facts", "links", "shape", "banned_phrases", "category"]),
  passed: z.boolean(),
  reasons: z.array(z.string()),
});
export const checkDraftResponse = z.object({
  draftId: z.uuid(),
  version: z.int(),
  verdict: z.enum(["pass", "fail"]),
  checks: z.array(ruleResult),
  review: z.object({
    /** skipped: a rule already failed, so the paid review wasn't run (the draft is held either way). */
    verdict: z.enum(["pass", "fail", "skipped"]),
    issues: z.array(reviewIssue),
    model: z.string().optional(),
    error: z.string().optional(),
  }),
});
export type CheckDraftResponse = z.infer<typeof checkDraftResponse>;

/** POST /api/internal/drafts: attach the Gmail draft id once n8n saved the checked draft in Gmail. */
export const recordDraftRequest = z.object({ draftId: z.uuid(), gmailDraftId: z.string().min(1) });
export const recordDraftResponse = z.object({ draftId: z.uuid(), status: z.string() });

/** POST /api/internal/approvals: ask the owner to approve on Telegram. */
export const requestApprovalRequest = z.object({ draftId: z.uuid() });
export const requestApprovalResponse = z.object({ approvalId: z.uuid() });

/** GET /api/internal/approvals/pending: for the morning briefing. */
export const pendingApprovalsResponse = z.object({
  items: z.array(
    z.object({
      approvalId: z.uuid(),
      draftId: z.uuid(),
      emailId: z.uuid(),
      fromEmail: z.string(),
      fromName: z.string().nullable(),
      subject: z.string(),
      summary: z.string().nullable(),
      requestedAt: z.string(),
    }),
  ),
});

/** POST /api/internal/sent: W2 sent the approved draft from Gmail. */
export const recordSentRequest = z.object({
  draftId: z.uuid(),
  gmailMessageId: z.string().min(1),
  sentAt: isoDate.optional(),
});

/** GET /api/internal/follow-ups/due */
export const dueFollowUpsResponse = z.object({
  items: z.array(
    z.object({
      followUpId: z.uuid(),
      emailId: z.uuid(),
      gmailThreadId: z.string(),
      toEmail: z.string(),
      subject: z.string(),
      sentAt: z.string(),
      dueAt: z.string(),
    }),
  ),
});

/** PATCH /api/internal/follow-ups/:id */
export const updateFollowUpRequest = z.object({ status: z.enum(followUpStatus.enumValues).exclude(["pending"]) });

/** POST /api/internal/tasks: mirror a Google Task n8n created. Idempotent on googleTaskId. */
export const mirrorTaskRequest = z.object({
  businessSlug: z.string().min(1),
  googleTaskId: z.string().min(1),
  title: z.string().min(1).max(500),
  notes: z.string().max(5000).optional(),
  dueAt: isoDate.optional(),
  status: z.enum(taskStatus.enumValues).default("open"),
  sourceEmailId: z.uuid().optional(),
});

/** POST /api/internal/events: mirror a Google Calendar event. Idempotent on googleEventId. */
export const mirrorEventRequest = z
  .object({
    businessSlug: z.string().min(1),
    googleEventId: z.string().min(1),
    title: z.string().min(1).max(500),
    startsAt: isoDate,
    endsAt: isoDate,
    sourceEmailId: z.uuid().optional(),
  })
  .refine((e) => new Date(e.endsAt) > new Date(e.startsAt), { message: "endsAt must be after startsAt", path: ["endsAt"] });

export const idResponse = z.object({ id: z.uuid() });
