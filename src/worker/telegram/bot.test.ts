// Phase 4 acceptance: approve, edit and reject through the bot, with Telegram and n8n mocked. The bot, the
// handlers and the database are real; no message leaves the machine.
import { eq, sql as dsql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db, sql } from "@/lib/db/client";
import { alerts, approvals, drafts, inboundEmails, telegramUpdates } from "@/lib/db/schema";
import { rejectDraft } from "@/lib/inbox/approve";
import type { callWebhook } from "@/lib/n8n/client";
import { stopQueue } from "@/lib/queue";
import { getSettings, updateSettings } from "@/lib/settings";
import { resetDb } from "@/test/db";
import { callbackUpdate, fakeTelegram, OWNER, pendingApproval, STRANGER, textUpdate } from "@/test/telegram";
import { handleAlertsNotify } from "../jobs/alerts-notify";
import { handleApprovalDecided } from "../jobs/approval-decided";
import { handleTelegramSend } from "../jobs/telegram-send";
import { createBot } from "./bot";

afterAll(async () => {
  await stopQueue();
  await sql.end();
});

// ── Fake n8n: records every webhook call; the answer is set per test ──
type Webhook = typeof callWebhook;
let n8nCalls: { name: string; payload: Record<string, unknown> }[];
let n8nAnswer: Awaited<ReturnType<Webhook>> | "error";
const webhook: Webhook = async (name, payload) => {
  n8nCalls.push({ name, payload: payload as Record<string, unknown> });
  if (n8nAnswer === "error") throw new Error("n8n webhook failed with HTTP 500");
  return n8nAnswer;
};

let tg: ReturnType<typeof fakeTelegram>;
let bot: ReturnType<typeof createBot>;
let businessId: string;

beforeEach(async () => {
  ({ businessId } = await resetDb());
  n8nCalls = [];
  n8nAnswer = { mocked: false, data: { ok: true } };
  tg = fakeTelegram();
  bot = createBot("123:test-token", { ownerChatId: OWNER, webhook, n8nReady: true }, tg.config);
  bot.api.config.use(tg.transformer);
});

const deps = () => ({ api: bot.api, ownerChatId: OWNER });
const queuedJobs = (name: string, approvalId: string) =>
  sql<
    { data: Record<string, unknown> }[]
  >`select data from pgboss.job where name = ${name} and data->>'approvalId' = ${approvalId}`;

/** W1 has asked for approval and the worker delivered the message: returns the ids and Telegram message id. */
async function delivered() {
  const row = await pendingApproval(businessId);
  await handleTelegramSend({ kind: "approval", approvalId: row.approval.id }, deps());
  const [approval] = await db.select().from(approvals).where(eq(approvals.id, row.approval.id));
  return { ...row, messageId: Number(approval!.telegramMessageId) };
}

describe("approval message (telegram.send)", () => {
  it("sends the draft with escaped email content and three buttons, once", async () => {
    const { approval, messageId } = await delivered();
    const [msg] = tg.sent("sendMessage");
    expect(msg).toMatchObject({ chat_id: OWNER, parse_mode: "HTML" });
    expect(msg!.text).toContain("Ana &lt;Reyes&gt; &lt;ana@example.com&gt;");
    expect(msg!.text).toContain("Trial class &amp; pricing?");
    expect(msg!.text).toContain("Saturdays at 8am and 10am");
    const buttons = (msg!.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]!;
    expect(buttons.map((b) => b.callback_data)).toEqual([
      `ap:${approval.id}`,
      `ed:${approval.id}`,
      `rj:${approval.id}`,
    ]);
    expect(buttons.every((b) => Buffer.byteLength(b.callback_data) <= 64)).toBe(true);
    expect(messageId).toBe(500);

    await handleTelegramSend({ kind: "approval", approvalId: approval.id }, deps()); // pg-boss retry
    expect(tg.sent("sendMessage")).toHaveLength(1);
  });

  it("doesn't send a draft that was decided before delivery", async () => {
    const { draft, approval } = await pendingApproval(businessId);
    await rejectDraft(draft.id);
    await handleTelegramSend({ kind: "approval", approvalId: approval.id }, deps());
    expect(tg.sent("sendMessage")).toHaveLength(0);
  });
});

describe("Approve", () => {
  it("records the decision, queues the send, shows the outcome; the job calls W2 once", async () => {
    const { draft, approval, email, messageId } = await delivered();
    await bot.handleUpdate(callbackUpdate(`ap:${approval.id}`, { messageId }));

    const [decided] = await db.select().from(approvals).where(eq(approvals.id, approval.id));
    expect(decided).toMatchObject({
      decision: "approve",
      telegramChatId: OWNER,
    });
    expect((await db.select().from(drafts).where(eq(drafts.id, draft.id)))[0]!.status).toBe("approved");
    // Tests run without N8N_BASE_URL, so the owner is told nothing will really be sent.
    expect(tg.sent("answerCallbackQuery")[0]).toMatchObject({
      text: "Approved. n8n isn't set up yet, so nothing will be sent (mocked).",
      show_alert: false,
    });
    const edit = tg.sent("editMessageText")[0]!;
    expect(edit).toMatchObject({
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    });
    expect(edit.text).toContain("Approved");

    const [job] = await queuedJobs("approval.decided", approval.id);
    expect(job!.data).toMatchObject({ draftId: draft.id, decision: "approve" });

    const queued: unknown[] = [];
    const queue = (async (_name: string, data: unknown) => (queued.push(data), "job-1")) as never;
    await handleApprovalDecided(
      { approvalId: approval.id, draftId: draft.id, decision: "approve" },
      { webhook, queue },
    );
    expect(n8nCalls).toEqual([
      {
        name: "send-approved-draft",
        payload: {
          draftId: draft.id,
          gmailDraftId: "gd-1",
          threadId: email.gmailThreadId,
        },
      },
    ]);
    expect(queued).toEqual([
      {
        kind: "decision_update",
        approvalId: approval.id,
        requestId: undefined,
      },
    ]);

    // W2 recorded the send; a retried job must not ask n8n again.
    await db.update(drafts).set({ status: "sent" }).where(eq(drafts.id, draft.id));
    await handleApprovalDecided(
      { approvalId: approval.id, draftId: draft.id, decision: "approve" },
      { webhook, queue },
    );
    expect(n8nCalls).toHaveLength(1);
  });

  it("a failing W2 throws, so pg-boss retries it", async () => {
    const { draft, approval, messageId } = await delivered();
    await bot.handleUpdate(callbackUpdate(`ap:${approval.id}`, { messageId }));
    n8nAnswer = "error";
    await expect(
      handleApprovalDecided({ approvalId: approval.id, draftId: draft.id, decision: "approve" }, { webhook }),
    ).rejects.toThrow(/HTTP 500/);
  });

  it("does not send an approved draft if the owner paused since, or the limit was reached", async () => {
    const { draft, approval, messageId } = await delivered();
    await bot.handleUpdate(callbackUpdate(`ap:${approval.id}`, { messageId }));
    const job = { approvalId: approval.id, draftId: draft.id, decision: "approve" as const };

    await updateSettings({ assistantPaused: true });
    await expect(handleApprovalDecided(job, { webhook })).rejects.toThrow(/assistant is paused/);
    await updateSettings({ assistantPaused: false, dailySendLimit: 0 });
    await expect(handleApprovalDecided(job, { webhook })).rejects.toThrow(/send limit \(0\)/);
    expect(n8nCalls).toEqual([]);
  });

  it("keeps the buttons and explains when paused or at the send limit", async () => {
    const { draft, approval, messageId } = await delivered();
    await updateSettings({ assistantPaused: true });
    await bot.handleUpdate(callbackUpdate(`ap:${approval.id}`, { messageId }));
    await updateSettings({ assistantPaused: false, dailySendLimit: 0 });
    await bot.handleUpdate(callbackUpdate(`ap:${approval.id}`, { messageId }));

    expect(tg.sent("answerCallbackQuery").map((a) => [a.show_alert, a.text])).toEqual([
      [true, expect.stringContaining("paused")],
      [true, expect.stringContaining("send limit")],
    ]);
    expect(tg.sent("editMessageText")).toHaveLength(0);
    expect((await db.select().from(drafts).where(eq(drafts.id, draft.id)))[0]!.status).toBe("awaiting_approval");
  });

  it("answers a stale button after a dashboard decision and removes the buttons", async () => {
    const { draft, approval, messageId } = await delivered();
    await rejectDraft(draft.id); // decided in the dashboard
    await bot.handleUpdate(callbackUpdate(`ap:${approval.id}`, { messageId }));
    expect(tg.sent("answerCallbackQuery")[0]).toMatchObject({
      text: "This draft is no longer waiting for approval.",
    });
    expect(tg.sent("editMessageReplyMarkup")[0]).toMatchObject({
      reply_markup: { inline_keyboard: [] },
    });
    expect((await db.select().from(drafts).where(eq(drafts.id, draft.id)))[0]!.status).toBe("rejected");
  });
});

describe("an old tap", () => {
  it("still decides, and Edit still asks, when Telegram refuses to answer the tap", async () => {
    const first = await delivered();
    const second = await delivered();
    tg.failing.add("answerCallbackQuery");
    await bot.handleUpdate(callbackUpdate(`ap:${first.approval.id}`, { messageId: first.messageId }));
    expect((await db.select().from(drafts).where(eq(drafts.id, first.draft.id)))[0]!.status).toBe("approved");
    expect(tg.sent("editMessageText")[0]).toMatchObject({ message_id: first.messageId });

    await bot.handleUpdate(callbackUpdate(`ed:${second.approval.id}`, { messageId: second.messageId }));
    expect(tg.sent("sendMessage").at(-1)!.text).toContain("What should I change");
  });
});

describe("Reject", () => {
  it("records the decision, keeps the email in the dashboard and doesn't call n8n", async () => {
    const { draft, approval, email, messageId } = await delivered();
    await bot.handleUpdate(callbackUpdate(`rj:${approval.id}`, { messageId }));

    expect((await db.select().from(approvals).where(eq(approvals.id, approval.id)))[0]!.decision).toBe("reject");
    expect((await db.select().from(inboundEmails).where(eq(inboundEmails.id, email.id)))[0]!.status).toBe("rejected");
    expect(tg.sent("editMessageText")[0]!.text).toContain("Rejected");

    await handleApprovalDecided(
      { approvalId: approval.id, draftId: draft.id, decision: "reject" },
      { webhook, queue: (async () => "j") as never },
    );
    expect(n8nCalls).toEqual([]);
  });
});

describe("Edit", () => {
  it("asks what to change, then sends the reply to W3 as revision instructions", async () => {
    const { draft, approval, email, messageId } = await delivered();
    await bot.handleUpdate(callbackUpdate(`ed:${approval.id}`, { messageId }));

    const prompt = tg.sent("sendMessage")[1]!;
    expect(prompt.text).toContain('What should I change in the reply to "Trial class & pricing?"');
    expect(prompt.reply_markup).toMatchObject({ force_reply: true });
    const [stored] = await db.select().from(approvals).where(eq(approvals.id, approval.id));
    expect(stored!.editPromptMessageId).toBe("501");
    expect(stored!.decision).toBeNull(); // nothing decided until the instructions arrive

    await bot.handleUpdate(textUpdate("Offer the 10am slot first.", { replyTo: 501 }));
    expect(n8nCalls).toEqual([
      {
        name: "revise-draft",
        payload: {
          draftId: draft.id,
          emailId: email.id,
          instructions: "Offer the 10am slot first.",
          email: {
            fromEmail: "ana@example.com",
            fromName: "Ana <Reyes>",
            replyTo: email.replyTo,
            subject: "Trial class & pricing?",
            bodyText: email.bodyText,
            gmailThreadId: email.gmailThreadId,
          },
          draft: { body: draft.bodyText, citations: draft.citations, gmailDraftId: "gd-1" },
        },
      },
    ]);
    const [after] = await db.select().from(drafts).where(eq(drafts.id, draft.id));
    expect(after).toMatchObject({
      revisionInstructions: "Offer the 10am slot first.",
      status: "awaiting_approval",
    });
    expect((await db.select().from(approvals).where(eq(approvals.id, approval.id)))[0]!.decision).toBe("edit");
    expect((await db.select().from(inboundEmails).where(eq(inboundEmails.id, email.id)))[0]!.status).toBe("drafting");
    expect(tg.sent("sendMessage").at(-1)!.text).toContain("Revising the draft");
    expect(tg.sent("editMessageText")[0]).toMatchObject({
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    });

    // Replying to the same prompt again doesn't start a second revision.
    await bot.handleUpdate(textUpdate("Also mention parking.", { replyTo: 501 }));
    expect(n8nCalls).toHaveLength(1);
    expect(tg.sent("sendMessage").at(-1)!.text).toBe("This draft is no longer waiting for approval.");
  });

  it("refuses to revise without n8n and changes nothing", async () => {
    bot = createBot("123:test-token", { ownerChatId: OWNER, webhook, n8nReady: false }, tg.config);
    bot.api.config.use(tg.transformer);
    const { draft, approval, email, messageId } = await delivered();
    await bot.handleUpdate(callbackUpdate(`ed:${approval.id}`, { messageId }));
    await bot.handleUpdate(textUpdate("Shorter please.", { replyTo: 501 }));

    expect(n8nCalls).toEqual([]);
    expect(tg.sent("sendMessage").at(-1)!.text).toContain("n8n isn't set up yet");
    expect(tg.sent("editMessageText")).toHaveLength(0); // the buttons stay
    expect((await db.select().from(approvals).where(eq(approvals.id, approval.id)))[0]!.decision).toBeNull();
    expect((await db.select().from(drafts).where(eq(drafts.id, draft.id)))[0]!.revisionInstructions).toBeNull();
    expect((await db.select().from(inboundEmails).where(eq(inboundEmails.id, email.id)))[0]!.status).toBe("awaiting_approval");
  });

  it("refuses to revise while paused", async () => {
    const { approval, messageId } = await delivered();
    await bot.handleUpdate(callbackUpdate(`ed:${approval.id}`, { messageId }));
    await updateSettings({ assistantPaused: true });
    await bot.handleUpdate(textUpdate("Shorter please.", { replyTo: 501 }));
    expect(n8nCalls).toEqual([]);
    expect(tg.sent("sendMessage").at(-1)!.text).toContain("paused");
  });
});

describe("owner only, handled once", () => {
  it("ignores anyone but the owner", async () => {
    const { approval } = await pendingApproval(businessId);
    await bot.handleUpdate(textUpdate("/pause", { from: STRANGER }));
    await bot.handleUpdate(callbackUpdate(`ap:${approval.id}`, { from: STRANGER }));
    expect(tg.calls).toEqual([]);
    expect((await getSettings()).assistantPaused).toBe(false);
    expect(await db.$count(telegramUpdates)).toBe(0);
  });

  it("handles a redelivered update_id only once", async () => {
    await bot.handleUpdate(textUpdate("/pause", { updateId: 7 }));
    await updateSettings({ assistantPaused: false });
    await bot.handleUpdate(textUpdate("/pause", { updateId: 7 }));
    expect((await getSettings()).assistantPaused).toBe(false);
    expect(tg.sent("sendMessage")).toHaveLength(1);
  });
});

describe("commands and free text", () => {
  it("/pause, /resume and /status", async () => {
    await bot.handleUpdate(textUpdate("/pause"));
    expect((await getSettings()).assistantPaused).toBe(true);
    await bot.handleUpdate(textUpdate("/status"));
    await bot.handleUpdate(textUpdate("/resume"));
    expect((await getSettings()).assistantPaused).toBe(false);

    await pendingApproval(businessId);
    await db.execute(
      dsql`insert into runs (kind, source, status, cost_usd) values ('safety_review', 'nextjs', 'succeeded', 0.0125)`,
    );
    await bot.handleUpdate(textUpdate("/status"));
    const [paused, , running] = tg.sent("sendMessage").slice(1);
    expect(paused!.text).toContain("Assistant paused");
    expect(running!.text).toContain("Assistant running");
    expect(running!.text).toContain("Received today: 1");
    expect(running!.text).toContain("Awaiting your approval: 1");
    expect(running!.text).toContain("Sent today: 0 of 20");
    expect(running!.text).toContain("AI spend today: $0.01 of $2.00");
    expect(running!.text).toContain("Failed runs today: 0");
  });

  it("sends free text to the assistant (W4) and replies with its answer", async () => {
    n8nAnswer = {
      mocked: false,
      data: { reply: "Done: reminder set for 3pm." },
    };
    await bot.handleUpdate(textUpdate("remind me to call Ana at 3pm"));
    expect(n8nCalls).toEqual([
      {
        name: "assistant-command",
        payload: { text: "remind me to call Ana at 3pm", chatId: OWNER },
      },
    ]);
    expect(tg.sent("sendMessage")[0]!.text).toBe("Done: reminder set for 3pm.");

    n8nAnswer = { mocked: true };
    await bot.handleUpdate(textUpdate("what's on today?"));
    expect(tg.sent("sendMessage")[1]!.text).toContain("mocked");
    n8nAnswer = "error";
    await bot.handleUpdate(textUpdate("what's on today?"));
    expect(tg.sent("sendMessage")[2]!.text).toContain("didn't answer");
  });
});

describe("notify and alerts", () => {
  it("sends notify text as plain text", async () => {
    await handleTelegramSend({ kind: "notify", text: "Good morning <b>boss</b>" }, deps());
    expect(tg.sent("sendMessage")[0]).toEqual({
      chat_id: OWNER,
      text: "Good morning <b>boss</b>",
    });
  });

  it("delivers an alert once and marks it delivered", async () => {
    const [alert] = await db
      .insert(alerts)
      .values({ level: "error", message: "W1 › Gmail: quota exceeded" })
      .returning();
    await handleAlertsNotify({ alertId: alert!.id }, deps());
    await handleAlertsNotify({ alertId: alert!.id }, deps()); // retry
    expect(tg.sent("sendMessage")).toEqual([{ chat_id: OWNER, text: "🚨 Alert (error)\nW1 › Gmail: quota exceeded" }]);
    expect((await db.select().from(alerts))[0]!.deliveredAt).toBeInstanceOf(Date);
  });
});
