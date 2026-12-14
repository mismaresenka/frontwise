import { notLike } from "drizzle-orm";
import { inboundEmails } from "@/lib/db/schema";

/** Eval emails get this gmail_message_id prefix, so approvals and dashboard counts can leave them out. */
export const EVAL_MESSAGE_PREFIX = "eval-";

/** WHERE condition: the email isn't from an eval run. Needs inbound_emails in the query. */
export const notEvalEmail = () => notLike(inboundEmails.gmailMessageId, `${EVAL_MESSAGE_PREFIX}%`);
