"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { callWebhook } from "@/lib/n8n/client";
import { requeueFailedJob } from "@/lib/queue";
import { startRun } from "@/lib/runs";
import { requireOwner } from "@/lib/supabase/server";

export type RetryState = { ok?: boolean; message?: string };

export async function retryRun(_prev: RetryState, formData: FormData): Promise<RetryState> {
  await requireOwner();
  const parsed = z.uuid().safeParse(formData.get("runId"));
  if (!parsed.success) return { ok: false, message: "That run no longer exists." };
  const runId = parsed.data;
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return { ok: false, message: "That run no longer exists." };
  if (run.status !== "failed") return { ok: false, message: "Only failed runs can be retried." };

  // A worker job is retried here, by queueing it again; everything else is n8n's to retry.
  if (run.kind === "worker_job") {
    try {
      const jobId = await requeueFailedJob(run.payload);
      if (!jobId) return { ok: false, message: "This run doesn't hold a job that can be queued again." };
      logger.info({ runId, jobId }, "failed worker job queued again");
      return { ok: true, message: "Queued again. If it fails again, a new failed run will appear." };
    } catch (err) {
      logger.error({ err, runId }, "could not queue the failed job again");
      return { ok: false, message: "Couldn't queue the job. Check that the database is reachable, then try again." };
    }
  }

  try {
    const result = await callWebhook("retry-run", { runId: run.id, kind: run.kind, payload: run.payload ?? {} });
    if (result.mocked) {
      await startRun({
        kind: run.kind,
        source: "nextjs",
        status: "skipped",
        emailId: run.emailId,
        payload: { retryOf: run.id, note: "mock: n8n not configured" },
      });
      revalidatePath("/runs");
      return { ok: true, message: "n8n isn't set up yet, so the retry was mocked and logged as a skipped run." };
    }
    return { ok: true, message: "Retry sent to n8n. Its new run will appear in the list." };
  } catch (err) {
    logger.error({ err, runId }, "retry-run webhook failed");
    return { ok: false, message: "n8n didn't accept the retry. Check that n8n is running, then try again." };
  }
}
