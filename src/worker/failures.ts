import { env } from "@/env";
import { db } from "@/lib/db/client";
import { alerts } from "@/lib/db/schema";
import { enqueue, QUEUES, type QueueName } from "@/lib/queue";
import { startRun } from "@/lib/runs";

const MAX_ERROR_LENGTH = 2000;

/** Removes bot tokens from error text before it is stored or shown: Telegram errors carry the token in the URL. */
export function redactSecrets(text: string): string {
  const redacted = text.replace(/bot\d+:[\w-]+/g, "bot<redacted>");
  return env.TELEGRAM_BOT_TOKEN ? redacted.replaceAll(env.TELEGRAM_BOT_TOKEN, "<redacted>") : redacted;
}

export const errorText = (err: unknown) => redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH);

/**
 * A job failed its final retry: record a failed `worker_job` run (its payload is enough to queue the job again
 * from the Runs page) and alert the owner.
 */
export async function recordFinalFailure(input: {
  queue: QueueName;
  jobId: string;
  data: unknown;
  attempts: number;
  error: unknown;
}): Promise<void> {
  const error = errorText(input.error);
  const run = await startRun({
    kind: "worker_job",
    source: "worker",
    status: "failed",
    error,
    payload: { queue: input.queue, jobId: input.jobId, data: input.data, attempts: input.attempts },
  });
  // An alert about a failed alert would go through the same failing path, again and again.
  if (input.queue === QUEUES.alertsNotify) return;

  const [alert] = await db
    .insert(alerts)
    .values({ level: "error", message: `Worker job ${input.queue} failed after ${input.attempts} attempts: ${error}`, runId: run.id })
    .returning();
  await enqueue(QUEUES.alertsNotify, { alertId: alert!.id });
}
