import { z } from "zod";

/** POST /api/internal/emails — n8n W1 registers a new Gmail message. Idempotent on gmailMessageId. */
export const registerEmailRequest = z.object({
  businessSlug: z.string().min(1),
  gmailMessageId: z.string().min(1),
  gmailThreadId: z.string().min(1),
  fromEmail: z.email(),
  fromName: z.string().nullish(),
  replyTo: z.email().nullish(),
  toEmails: z.array(z.email()).default([]),
  ccEmails: z.array(z.email()).default([]),
  subject: z.string().default(""),
  bodyText: z.string().default(""),
  receivedAt: z.iso.datetime({ offset: true }),
  source: z.enum(["gmail", "test"]).default("gmail"),
});
export type RegisterEmailRequest = z.input<typeof registerEmailRequest>;

/** 200 response. When the assistant is paused, a new email is still saved and the reply is 423 { paused, emailId }. */
export const registerEmailResponse = z.object({
  status: z.enum(["new", "duplicate"]),
  emailId: z.uuid(),
});
export type RegisterEmailResponse = z.infer<typeof registerEmailResponse>;
