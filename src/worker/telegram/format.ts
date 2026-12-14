import type { AssistantStatus } from "@/lib/inbox/status";

/** Telegram's limit for one message's text. */
export const TELEGRAM_MAX = 4096;

/** Escapes text for Telegram's HTML parse mode (only &, < and > are special). Email content is never trusted. */
export const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Cuts text to at most max characters, ending with a marker when it was cut. */
export function truncate(text: string, max: number, marker = "…"): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - marker.length)).trimEnd() + marker;
}

/** Callback data on the approval buttons: "ap:<uuid>" is 39 bytes, under Telegram's 64-byte limit. */
export const CALLBACK = { approve: "ap", edit: "ed", reject: "rj" } as const;
export type CallbackAction = keyof typeof CALLBACK;
const CALLBACK_RE = /^(ap|ed|rj):([0-9a-f-]{36})$/;

export function parseCallback(data: string): { action: CallbackAction; approvalId: string } | null {
  const m = CALLBACK_RE.exec(data);
  if (!m) return null;
  const action = (Object.keys(CALLBACK) as CallbackAction[]).find((k) => CALLBACK[k] === m[1])!;
  return { action, approvalId: m[2]! };
}

export const approvalKeyboard = (approvalId: string) => ({
  inline_keyboard: [
    [
      {
        text: "✅ Approve",
        callback_data: `${CALLBACK.approve}:${approvalId}`,
      },
      { text: "✏️ Edit", callback_data: `${CALLBACK.edit}:${approvalId}` },
      { text: "❌ Reject", callback_data: `${CALLBACK.reject}:${approvalId}` },
    ],
  ],
});

export type ApprovalView = {
  fromName: string | null;
  fromEmail: string;
  subject: string;
  summary: string | null;
  draftBody: string;
  version: number;
};

const OUTCOME = {
  approve: "✅ <b>Approved</b>",
  reject: "❌ <b>Rejected</b>: the email stays in the dashboard.",
  edit: "✏️ <b>Edit requested</b>: a revised draft will follow.",
} as const;
export type Outcome = keyof typeof OUTCOME;

/**
 * The approval message, in HTML parse mode. Every piece of email content is escaped, and the draft is cut so the
 * whole message fits in one Telegram message. With an outcome, it's the same message after the decision.
 */
export function approvalMessage(view: ApprovalView, outcome?: Outcome): string {
  const from = view.fromName ? `${view.fromName} <${view.fromEmail}>` : view.fromEmail;
  const head = [
    "📨 <b>Draft reply for approval</b>" + (view.version > 1 ? ` (version ${view.version})` : ""),
    `<b>From:</b> ${escapeHtml(from)}`,
    `<b>Subject:</b> ${escapeHtml(truncate(view.subject, 200))}`,
    view.summary ? `<b>Summary:</b> ${escapeHtml(truncate(view.summary, 500))}` : null,
    "",
    "<b>Draft:</b>",
  ]
    .filter((line) => line !== null)
    .join("\n");
  const tail = outcome ? `\n\n${OUTCOME[outcome]}` : "";
  const marker = "\n…(truncated; full draft in the dashboard)";
  // Escaping can lengthen the body, so cut the raw text until its escaped form fits the space left.
  const room = TELEGRAM_MAX - head.length - tail.length - "\n<blockquote></blockquote>".length;
  let max = room;
  let body = escapeHtml(truncate(view.draftBody, max, marker));
  while (body.length > room) {
    max -= body.length - room; // shrinks by the overshoot each round, so this ends
    body = escapeHtml(truncate(view.draftBody, max, marker));
  }
  return `${head}\n<blockquote>${body}</blockquote>${tail}`;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

export function statusMessage(s: AssistantStatus): string {
  return [
    s.paused ? "⏸️ <b>Assistant paused</b>: nothing is sent. /resume to continue." : "▶️ <b>Assistant running</b>",
    "",
    `Received today: ${s.receivedToday}`,
    `Awaiting your approval: ${s.awaitingApproval}`,
    `Held for you: ${s.held}`,
    `Sent today: ${s.sentToday} of ${s.dailySendLimit}`,
    `AI spend today: ${usd(s.spendTodayUsd)} of ${usd(s.dailySpendCapUsd)}`,
    `Failed runs today: ${s.failedRunsToday}${s.failedRunsToday > 0 ? " (see Runs in the dashboard)" : ""}`,
  ].join("\n");
}

export const HELP = [
  "I'm the Frontwise assistant for your inbox.",
  "",
  "Drafts arrive here with Approve, Edit and Reject buttons.",
  "Anything else you type goes to the assistant (for example: remind me to call Ana at 3pm).",
  "",
  "/status: today's numbers",
  "/pause: stop all sending",
  "/resume: start sending again",
].join("\n");

const ALERT_ICON = { info: "ℹ️", warning: "⚠️", error: "🚨" } as const;
export const alertMessage = (level: keyof typeof ALERT_ICON, message: string) =>
  truncate(`${ALERT_ICON[level]} Alert (${level})\n${message}`, TELEGRAM_MAX);
