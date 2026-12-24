import { and, eq } from "drizzle-orm";
import { errorBody } from "@/lib/contracts/errors";
import { type AlertRequest, alertRequest, type OkResponse } from "@/lib/contracts/notify";
import { db } from "@/lib/db/client";
import { alerts, runs } from "@/lib/db/schema";
import { internalRoute } from "@/lib/internal-api";
import { logger } from "@/lib/logger";
import { enqueue, QUEUES } from "@/lib/queue";
import { endRun } from "@/lib/runs";

/**
 * n8n reports a failed call to this app as `503 - "<our JSON error body, escaped>"`, and W1's Stop node puts
 * "<node> failed: " in front. Pulls out the readable parts; null for any other text, which is then shown as is.
 */
function parseCallError(error: string) {
  const match = /^(?:(.+?) failed: )?(\d{3}) - (.+)$/s.exec(error.trim());
  if (!match) return null;
  try {
    let reply: unknown = JSON.parse(match[3]!);
    if (typeof reply === "string") reply = JSON.parse(reply);
    const { data } = errorBody.safeParse(reply);
    return data ? { node: match[1], status: match[2], text: data.error.message } : null;
  } catch {
    return null;
  }
}

function alertText({ workflow, node, error, executionId }: AlertRequest): string {
  const call = parseCallError(error);
  const where = [workflow && `${workflow} failed`, call?.node ?? node].filter(Boolean).join(": ");
  const ids = [call && `Error ${call.status}`, executionId && `execution ${executionId}`].filter(Boolean).join(" · ");
  return [where, call?.text ?? error, ids].filter(Boolean).join("\n\n");
}

// Not pausable: alerts must reach the owner while the assistant is paused.
export const POST = internalRoute({ body: alertRequest }, async ({ body, requestId }) => {
  const message = alertText(body);
  // The alert leaves out details such as the failed call's request id, so keep the original text here.
  logger.warn({ requestId, executionId: body.executionId, error: body.error }, "failure reported");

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
