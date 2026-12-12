import { PgBoss } from "pg-boss";
import { env } from "@/env";
import type { AlertsNotifyJob, ApprovalDecidedJob, TelegramSendJob } from "@/lib/contracts/jobs";
import { logger } from "@/lib/logger";

/** Queue names from BUILD_PLAN Phase 4. Next.js only sends; the worker (src/worker) consumes them. */
export const QUEUES = {
  telegramSend: "telegram.send",
  approvalDecided: "approval.decided",
  alertsNotify: "alerts.notify",
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** The payload each queue carries (zod schemas in src/lib/contracts/jobs.ts). */
export type JobData = {
  [QUEUES.telegramSend]: TelegramSendJob;
  [QUEUES.approvalDecided]: ApprovalDecidedJob;
  [QUEUES.alertsNotify]: AlertsNotifyJob;
};

/** Up to 5 retries, 5s doubling each time (5, 10, 20, 40, 80s). The worker creates queues with the same policy. */
export const retryPolicy = { retryLimit: 5, retryDelay: 5, retryBackoff: true };

// One instance per process, kept on globalThis so dev hot reloads don't open new pools.
const store = globalThis as { frontwiseBoss?: Promise<PgBoss> };

function getBoss(): Promise<PgBoss> {
  store.frontwiseBoss ??= (async () => {
    // Send-only: maintenance and scheduling belong to the worker (Phase 4).
    const boss = new PgBoss({
      connectionString: env.DATABASE_URL,
      supervise: false,
      schedule: false,
      max: 2,
    });
    boss.on("error", (err) => logger.error({ err }, "pg-boss error"));
    await boss.start();
    for (const name of Object.values(QUEUES)) await boss.createQueue(name, retryPolicy);
    return boss;
  })().catch((err: unknown) => {
    store.frontwiseBoss = undefined; // let the next call retry the connection
    throw err;
  });
  return store.frontwiseBoss;
}

export async function enqueue<Q extends QueueName>(name: Q, data: JobData[Q]): Promise<string> {
  const id = await (await getBoss()).send(name, data);
  if (!id) throw new Error(`pg-boss did not accept a job for ${name}`);
  return id;
}

/** Tests and scripts call this so the process can exit. */
export async function stopQueue(): Promise<void> {
  const boss = await store.frontwiseBoss?.catch(() => undefined);
  store.frontwiseBoss = undefined;
  await boss?.stop({ graceful: false });
}
