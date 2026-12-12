import { eq } from "drizzle-orm";
import { Bot, type BotConfig, type Context } from "grammy";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { approvals, telegramUpdates } from "@/lib/db/schema";
import { approveDraft, rejectDraft } from "@/lib/inbox/approve";
import { findPendingApproval, requestRevision } from "@/lib/inbox/revise";
import { assistantStatus } from "@/lib/inbox/status";
import { logger } from "@/lib/logger";
import { callWebhook, n8nConfigured } from "@/lib/n8n/client";
import { updateSettings } from "@/lib/settings";
import { loadApproval } from "./approval-data";
import { showDecision } from "./edit-message";
import { HELP, parseCallback, statusMessage, truncate, TELEGRAM_MAX } from "./format";

const log = logger.child({ component: "telegram" });

export type BotDeps = {
  ownerChatId: string;
  /** n8n webhooks; tests pass a fake. */
  webhook?: typeof callWebhook;
  /** Whether n8n is configured (N8N_BASE_URL); tests set it. */
  n8nReady?: boolean;
};

const assistantReply = z.object({ reply: z.string().min(1) });

/**
 * The owner's bot. Only TELEGRAM_OWNER_CHAT_ID is answered; each update_id is handled once. Pass `botInfo` in
 * config to skip the getMe call (tests do).
 */
export function createBot(token: string, { ownerChatId, webhook = callWebhook, n8nReady = n8nConfigured() }: BotDeps, config?: BotConfig<Context>) {
  const bot = new Bot(token, config);

  // 1. Owner only: everyone else is ignored and logged.
  bot.use(async (ctx, next) => {
    const chatId = ctx.chat?.id ?? ctx.from?.id;
    if (String(chatId) !== ownerChatId) {
      log.warn(
        {
          updateId: ctx.update.update_id,
          chatId,
          username: ctx.from?.username,
        },
        "ignored update from a stranger",
      );
      return;
    }
    await next();
  });

  // 2. Handled once: a redelivered update_id is skipped.
  bot.use(async (ctx, next) => {
    const [fresh] = await db
      .insert(telegramUpdates)
      .values({ updateId: ctx.update.update_id })
      .onConflictDoNothing()
      .returning({ id: telegramUpdates.id });
    if (!fresh) {
      log.info({ updateId: ctx.update.update_id }, "skipped an update that was already handled");
      return;
    }
    await next();
  });

  bot.command(["start", "help"], (ctx) => ctx.reply(HELP));
  bot.command("status", async (ctx) => ctx.reply(statusMessage(await assistantStatus()), { parse_mode: "HTML" }));
  bot.command("pause", async (ctx) => {
    await updateSettings({ assistantPaused: true });
    log.info("assistant paused from Telegram");
    await ctx.reply("⏸️ Paused. Nothing will be sent until you /resume.");
  });
  bot.command("resume", async (ctx) => {
    await updateSettings({ assistantPaused: false });
    log.info("assistant resumed from Telegram");
    await ctx.reply("▶️ Resumed. Approved drafts will be sent again.");
  });

  // Approve, Edit and Reject buttons.
  bot.on("callback_query:data", async (ctx) => {
    // Telegram refuses answers to old taps (for example, made while the worker was down). That's cosmetic: the
    // decision itself must still go through.
    const answer = (other?: Parameters<typeof ctx.answerCallbackQuery>[0]) =>
      ctx.answerCallbackQuery(other).catch((err: unknown) => log.warn({ err }, "could not answer a button tap"));
    const parsed = parseCallback(ctx.callbackQuery.data);
    const row = parsed && (await loadApproval(parsed.approvalId));
    if (!parsed || !row) return answer({ text: "I don't know this draft any more." });
    const chat = { telegramChatId: String(ctx.chat?.id ?? ownerChatId) };
    const stale = async () => {
      await answer({ text: "This draft is no longer waiting for approval." });
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => {});
    };

    if (parsed.action === "edit") {
      if (!(await findPendingApproval(row.approval.id))) return stale();
      await answer();
      const prompt = await ctx.reply(
        `What should I change in the reply to "${truncate(row.email.subject, 100)}"? Reply to this message.`,
        {
          reply_markup: {
            force_reply: true,
            input_field_placeholder: "e.g. offer the 10am slot as well",
          },
        },
      );
      await db
        .update(approvals)
        .set({ editPromptMessageId: String(prompt.message_id) })
        .where(eq(approvals.id, row.approval.id));
      return;
    }

    const result =
      parsed.action === "approve" ? await approveDraft(row.draft.id, chat) : await rejectDraft(row.draft.id, chat);
    if (!result.ok && result.reason === "not_awaiting") return stale();
    // Paused or at the send limit: the buttons stay so the owner can try again later.
    await answer({ text: result.message, show_alert: !result.ok });
    if (result.ok) {
      const decided = await loadApproval(row.approval.id);
      if (decided) await showDecision(ctx.api, decided);
    }
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text;

    // A reply to "What should I change?" carries revision instructions.
    const replyTo = ctx.message.reply_to_message?.message_id;
    if (replyTo !== undefined) {
      const [approval] = await db
        .select()
        .from(approvals)
        .where(eq(approvals.editPromptMessageId, String(replyTo)));
      if (approval) {
        const result = await requestRevision(approval.id, text, { telegramChatId: String(ctx.chat.id) }, { webhook, n8nReady });
        await ctx.reply(result.message);
        if (result.ok) {
          const decided = await loadApproval(approval.id);
          if (decided) await showDecision(ctx.api, decided);
        }
        return;
      }
    }

    if (text.startsWith("/")) return ctx.reply(HELP); // an unknown command

    // Anything else is a command for the assistant (n8n W4).
    try {
      const result = await webhook("assistant-command", {
        text,
        chatId: String(ctx.chat.id),
      });
      if (result.mocked) return ctx.reply("n8n isn't set up yet, so I can't run assistant commands (mocked).");
      const parsed = assistantReply.safeParse(result.data);
      if (!parsed.success) {
        log.error({ data: result.data }, "assistant-command returned no reply");
        return ctx.reply("The assistant answered without a reply. Check the n8n execution.");
      }
      await ctx.reply(truncate(parsed.data.reply, TELEGRAM_MAX));
    } catch (err) {
      log.error({ err }, "assistant-command webhook failed");
      await ctx.reply("The assistant didn't answer (n8n error). Try again in a minute.");
    }
  });

  bot.on("message", (ctx) => ctx.reply("I only understand text. Send /help for what I can do."));

  bot.catch(({ error, ctx }) => log.error({ err: error, updateId: ctx.update.update_id }, "bot handler failed"));
  return bot;
}
