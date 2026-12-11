import { alertRequest, type OkResponse } from "@/lib/contracts/notify";
import { db } from "@/lib/db/client";
import { alerts } from "@/lib/db/schema";
import { internalRoute } from "@/lib/internal-api";
import { enqueue, QUEUES } from "@/lib/queue";

// Not pausable: alerts must reach the owner while the assistant is paused.
export const POST = internalRoute({ body: alertRequest }, async ({ body, requestId }) => {
  const where = [body.workflow, body.node].filter(Boolean).join(" › ");
  const message = [where, body.error].filter(Boolean).join(": ") + (body.executionId ? ` (execution ${body.executionId})` : "");

  // Stored first so the dashboard shows it even if delivery fails; the worker sets delivered_at.
  const [alert] = await db.insert(alerts).values({ level: body.level, message, runId: body.runId }).returning();
  if (!alert) throw new Error("insert into alerts returned no row");
  await enqueue(QUEUES.alertsNotify, { alertId: alert.id, requestId });
  return { status: 202, data: { ok: true } satisfies OkResponse };
});
