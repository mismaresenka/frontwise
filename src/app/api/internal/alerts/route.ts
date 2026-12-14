import { and, eq } from "drizzle-orm";
import { alertRequest, type OkResponse } from "@/lib/contracts/notify";
import { db } from "@/lib/db/client";
import { alerts, runs } from "@/lib/db/schema";
import { internalRoute } from "@/lib/internal-api";
import { enqueue, QUEUES } from "@/lib/queue";
import { endRun } from "@/lib/runs";

// Not pausable: alerts must reach the owner while the assistant is paused.
export const POST = internalRoute({ body: alertRequest }, async ({ body, requestId }) => {
  const where = [body.workflow, body.node].filter(Boolean).join(" › ");
  const message = [where, body.error].filter(Boolean).join(": ") + (body.executionId ? ` (execution ${body.executionId})` : "");

  // W7 can't know the crashed workflow's runId, only its execution id: fail the runs it left `started`.
  let runId = body.runId;
  if (body.executionId) {
    const crashed = await db
      .select({ id: runs.id })
      .from(runs)
      .where(and(eq(runs.externalId, body.executionId), eq(runs.status, "started")));
    for (const run of crashed) await endRun(run.id, { status: "failed", error: message });
    runId ??= crashed[0]?.id;
  }

  // Stored first so the dashboard shows it even if delivery fails; the worker sets delivered_at.
  const [alert] = await db.insert(alerts).values({ level: body.level, message, runId }).returning();
  if (!alert) throw new Error("insert into alerts returned no row");
  await enqueue(QUEUES.alertsNotify, { alertId: alert.id, requestId });
  return { status: 202, data: { ok: true } satisfies OkResponse };
});
