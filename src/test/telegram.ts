import type { BotConfig, Context, Transformer } from "grammy";
import type { Update } from "grammy/types";

import { db } from "@/lib/db/client";
import { approvals, drafts, inboundEmails } from "@/lib/db/schema";

export const OWNER = "424242";
export const STRANGER = "999";

/**
 * A fake Telegram: every Bot API call is recorded and answered locally, nothing reaches api.telegram.org.
 * botInfo is fixed so grammY never calls getMe.
 */
export function fakeTelegram() {
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  let nextMessageId = 500;
  const failing = new Set<string>(); // methods Telegram refuses, e.g. answerCallbackQuery on an old tap
  const transformer: Transformer = async (_prev, method, payload) => {
    const p = payload as Record<string, unknown>;
    calls.push({ method, payload: p });
    if (failing.has(method)) {
      return { ok: false, error_code: 400, description: "Bad Request: query is too old and response timeout expired" } as never;
    }
    const result =
      method === "sendMessage"
        ? {
            message_id: nextMessageId++,
            date: 0,
            chat: { id: Number(p.chat_id), type: "private" },
            text: p.text,
          }
        : true;
    return { ok: true, result } as never;
  };
  const config: BotConfig<Context> = {
    botInfo: {
      id: 1,
      is_bot: true,
      first_name: "Frontwise",
      username: "frontwise_test_bot",
    } as NonNullable<BotConfig<Context>["botInfo"]>,
  };
  const sent = (method: string) => calls.filter((c) => c.method === method).map((c) => c.payload);
  return { calls, transformer, config, sent, failing };
}

let updateId = 1000;
const person = (id: string) => ({
  id: Number(id),
  is_bot: false,
  first_name: "Owner",
});
const chat = (id: string) => ({
  id: Number(id),
  type: "private" as const,
  first_name: "Owner",
});

/** A text message update; "/status" style text gets the bot_command entity Telegram adds. */
export function textUpdate(text: string, opts: { from?: string; replyTo?: number; updateId?: number } = {}) {
  const from = opts.from ?? OWNER;
  const command = /^\/\w+/.exec(text)?.[0];
  return {
    update_id: opts.updateId ?? updateId++,
    message: {
      message_id: updateId,
      date: 0,
      chat: chat(from),
      from: person(from),
      text,
      ...(command
        ? {
            entities: [
              {
                type: "bot_command" as const,
                offset: 0,
                length: command.length,
              },
            ],
          }
        : {}),
      ...(opts.replyTo
        ? {
            reply_to_message: {
              message_id: opts.replyTo,
              date: 0,
              chat: chat(from),
              text: "What should I change?",
            },
          }
        : {}),
    },
  } as Update; // a fake carries only the fields the bot reads
}

export function callbackUpdate(data: string, opts: { from?: string; messageId?: number } = {}) {
  const from = opts.from ?? OWNER;
  return {
    update_id: updateId++,
    callback_query: {
      id: `cb-${updateId}`,
      from: person(from),
      chat_instance: "ci",
      data,
      message: {
        message_id: opts.messageId ?? 500,
        date: 0,
        chat: chat(from),
        text: "Draft reply for approval",
      },
    },
  };
}

/** An email with one draft awaiting approval and a pending approval, as W1 leaves them. */
export async function pendingApproval(
  businessId: string,
  body = "Hey Ana, trial classes run Saturdays at 8am and 10am.",
) {
  const [email] = await db
    .insert(inboundEmails)
    .values({
      businessId,
      gmailMessageId: `msg-${crypto.randomUUID()}`,
      gmailThreadId: "thread-1",
      fromEmail: "ana@example.com",
      fromName: "Ana <Reyes>",
      subject: "Trial class & pricing?",
      bodyText: "Can I try a class?",
      receivedAt: new Date(),
      summary: "Asks about a trial class.",
      status: "awaiting_approval",
    })
    .returning();
  const [draft] = await db
    .insert(drafts)
    .values({
      emailId: email!.id,
      version: 1,
      bodyText: body,
      status: "awaiting_approval",
      gmailDraftId: "gd-1",
    })
    .returning();
  const [approval] = await db.insert(approvals).values({ draftId: draft!.id }).returning();
  return { email: email!, draft: draft!, approval: approval! };
}
