import { type Api, GrammyError } from "grammy";
import { approvalMessage } from "./format";
import { type ApprovalRow, toView } from "./approval-data";

// Editing to identical content, or a message the owner deleted, isn't a failure worth retrying.
const HARMLESS = /message is not modified|message to edit not found/i;

/** Rewrites an approval message to show its decision and removes the buttons. */
export async function showDecision(api: Api, row: ApprovalRow): Promise<void> {
  const { approval } = row;
  if (!approval.telegramMessageId || !approval.telegramChatId || !approval.decision) return;
  try {
    await api.editMessageText(
      approval.telegramChatId,
      Number(approval.telegramMessageId),
      approvalMessage(toView(row), approval.decision),
      {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [] },
      },
    );
  } catch (err) {
    if (err instanceof GrammyError && HARMLESS.test(err.description)) return;
    throw err;
  }
}
