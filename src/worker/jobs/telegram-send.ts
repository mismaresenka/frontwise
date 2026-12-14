import { eq } from "drizzle-orm";
import type { Api } from "grammy";
import type { TelegramSendJob } from "@/lib/contracts/jobs";
import { db } from "@/lib/db/client";
import { approvals } from "@/lib/db/schema";
import { faultMessage, faultOn } from "@/lib/faults";
import { logger } from "@/lib/logger";
import { loadApproval, toView } from "../telegram/approval-data";
import { showDecision } from "../telegram/edit-message";
import { approvalKeyboard, approvalMessage, truncate, TELEGRAM_MAX } from "../telegram/format";

export type TelegramDeps = { api: Api; ownerChatId: string };

/** telegram.send: a throw makes pg-boss retry with backoff, so every branch is safe to run twice. */
export async function handleTelegramSend(job: TelegramSendJob, { api, ownerChatId }: TelegramDeps): Promise<void> {
  // alerts.notify has its own handler, so the alert about this failure still gets through.
  if (await faultOn("telegram_send")) throw new Error(faultMessage("telegram_send"));
  switch (job.kind) {
    case "notify":
      // Text from n8n goes out as plain text: no parse mode, so nothing in it can break the formatting.
      await api.sendMessage(ownerChatId, truncate(job.text, TELEGRAM_MAX));
      return;

    case "approval": {
      const row = await loadApproval(job.approvalId);
      if (!row) return logger.warn({ approvalId: job.approvalId }, "approval to send no longer exists");
      if (row.approval.telegramMessageId) return; // already sent: a retry after the send succeeded
      if (row.approval.decision || row.draft.status !== "awaiting_approval") return; // decided before delivery
      const sent = await api.sendMessage(ownerChatId, approvalMessage(toView(row)), {
        parse_mode: "HTML",
        reply_markup: approvalKeyboard(row.approval.id),
      });
      await db
        .update(approvals)
        .set({
          telegramMessageId: String(sent.message_id),
          telegramChatId: String(sent.chat.id),
        })
        .where(eq(approvals.id, row.approval.id));
      return;
    }

    case "decision_update": {
      const row = await loadApproval(job.approvalId);
      if (row) await showDecision(api, row);
      return;
    }
  }
}
