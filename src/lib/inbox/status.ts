import { and, count, eq, gte, sql as dsql, sum } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { drafts, inboundEmails, runs } from "@/lib/db/schema";
import { notEvalEmail } from "@/lib/evals/marker";
import { getDisplayTimezone } from "@/lib/format";
import { sentTodayCount } from "@/lib/inbox/approve";
import { getSettings } from "@/lib/settings";

export type AssistantStatus = {
  paused: boolean;
  receivedToday: number;
  awaitingApproval: number;
  held: number;
  sentToday: number;
  dailySendLimit: number;
  spendTodayUsd: number;
  dailySpendCapUsd: number;
  failedRunsToday: number;
};

/**
 * Numbers for the bot's /status. Eval emails are left out; their AI spend still counts, since it's real.
 * "Today" is the calendar day in the business timezone; awaiting and held are
 * what's waiting on the owner right now.
 */
export async function assistantStatus(): Promise<AssistantStatus> {
  const tz = await getDisplayTimezone();
  const startOfDay = dsql`(date_trunc('day', now() at time zone ${tz}) at time zone ${tz})`;
  const [settings, [received], [awaiting], [held], sentToday, [spend], [failed]] = await Promise.all([
    getSettings(),
    db.select({ n: count() }).from(inboundEmails).where(and(gte(inboundEmails.receivedAt, startOfDay), notEvalEmail())),
    db
      .select({ n: count() })
      .from(drafts)
      .innerJoin(inboundEmails, eq(inboundEmails.id, drafts.emailId))
      .where(and(eq(drafts.status, "awaiting_approval"), notEvalEmail())),
    db.select({ n: count() }).from(inboundEmails).where(and(eq(inboundEmails.status, "held"), notEvalEmail())),
    sentTodayCount(),
    db
      .select({ usd: sum(runs.costUsd).mapWith(Number) })
      .from(runs)
      .where(gte(runs.createdAt, startOfDay)),
    db
      .select({ n: count() })
      .from(runs)
      .where(and(gte(runs.createdAt, startOfDay), eq(runs.status, "failed"))),
  ]);
  return {
    paused: settings.assistantPaused,
    receivedToday: received?.n ?? 0,
    awaitingApproval: awaiting?.n ?? 0,
    held: held?.n ?? 0,
    sentToday,
    dailySendLimit: settings.dailySendLimit,
    spendTodayUsd: spend?.usd ?? 0,
    dailySpendCapUsd: settings.dailySpendCapUsd,
    failedRunsToday: failed?.n ?? 0,
  };
}
