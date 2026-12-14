// The worker: pg-boss consumers (with retries and backoff) and the owner's Telegram bot (long polling).
import { GrammyError } from "grammy";
import { PgBoss } from "pg-boss";
import type { z } from "zod";
import { env } from "../env";
import { alertsNotifyJob, approvalDecidedJob, telegramSendJob } from "../lib/contracts/jobs";
import { logger } from "../lib/logger";
import { QUEUES, retryPolicy, type QueueName } from "../lib/queue";
import { handleAlertsNotify } from "./jobs/alerts-notify";
import { handleApprovalDecided } from "./jobs/approval-decided";
import { handleTelegramSend } from "./jobs/telegram-send";
import { errorText, recordFinalFailure } from "./failures";
import { createBot } from "./telegram/bot";

const log = logger.child({ component: "worker" });

async function main() {
  const boss = new PgBoss({ connectionString: env.DATABASE_URL });
  boss.on("error", (err) => log.error({ err }, "pg-boss error"));
  await boss.start();
  for (const name of Object.values(QUEUES)) await boss.createQueue(name, retryPolicy);

  /**
   * Parses each job before handling it. A malformed payload is logged and dropped: retrying it can't help.
   * A throw fails the job and pg-boss retries it with backoff; the final failure becomes a failed run and an alert.
   */
  async function consume<S extends z.ZodType>(name: QueueName, schema: S, handle: (data: z.infer<S>) => Promise<void>) {
    await boss.work(name, { includeMetadata: true }, async (jobs) => {
      for (const job of jobs) {
        const parsed = schema.safeParse(job.data);
        if (!parsed.success) {
          log.error({ queue: name, jobId: job.id, issues: parsed.error.issues }, "dropped a malformed job");
          continue;
        }
        try {
          await handle(parsed.data);
        } catch (err) {
          const attempts = job.retryCount + 1;
          const final = job.retryCount >= job.retryLimit;
          log.warn({ queue: name, jobId: job.id, attempts, final, error: errorText(err) }, "job failed");
          if (final) {
            await recordFinalFailure({ queue: name, jobId: job.id, data: job.data, attempts, error: err }).catch(
              (recordErr: unknown) => log.error({ err: recordErr, jobId: job.id }, "could not record the failed job"),
            );
          }
          // pg-boss stores the thrown error on the job, so it gets the redacted text too.
          throw new Error(errorText(err));
        }
      }
    });
    log.info({ queue: name }, "consuming");
  }

  await consume(QUEUES.approvalDecided, approvalDecidedJob, (job) => handleApprovalDecided(job));

  const bot =
    env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_OWNER_CHAT_ID
      ? createBot(env.TELEGRAM_BOT_TOKEN, {
          ownerChatId: env.TELEGRAM_OWNER_CHAT_ID,
        })
      : null;
  if (bot && env.TELEGRAM_OWNER_CHAT_ID) {
    const deps = { api: bot.api, ownerChatId: env.TELEGRAM_OWNER_CHAT_ID };
    await consume(QUEUES.telegramSend, telegramSendJob, (job) => handleTelegramSend(job, deps));
    await consume(QUEUES.alertsNotify, alertsNotifyJob, (job) => handleAlertsNotify(job, deps));
    // Resolves when the bot stops. Sending still works if polling fails, so the jobs keep running.
    void bot
      .start({
        allowed_updates: ["message", "callback_query"],
        onStart: (me) => log.info({ bot: me.username }, "telegram bot polling"),
      })
      .catch((err: unknown) => {
        if (err instanceof GrammyError && err.error_code === 409) {
          log.error(
            "another process is polling this bot token: run either `pnpm worker` or the Compose worker, not both",
          );
        } else if (err instanceof GrammyError && err.error_code === 401) {
          log.error("Telegram rejected TELEGRAM_BOT_TOKEN (401): check the token from @BotFather");
        } else {
          log.error({ err }, "telegram polling stopped");
        }
      });
  } else {
    log.warn(
      "TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_CHAT_ID are unset: the bot is off; telegram.send and alerts.notify jobs wait in the queue",
    );
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, async () => {
      log.info({ signal }, "worker stopping");
      await bot?.stop();
      await boss.stop({ graceful: true, timeout: 10_000 });
      process.exit(0);
    });
  }
}

main().catch((err: unknown) => {
  log.fatal({ err }, "worker failed to start");
  process.exit(1);
});
