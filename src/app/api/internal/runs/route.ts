import { reportRunRequest, type ReportRunResponse } from "@/lib/contracts/runs";
import { ApiError, internalRoute } from "@/lib/internal-api";
import { endRun, startRun } from "@/lib/runs";

export const POST = internalRoute({ body: reportRunRequest }, async ({ body }) => {
  if (body.action === "start") {
    const { kind, source, externalId, emailId, model, payload } = body;
    const run = await startRun({ kind, source, externalId, emailId, model, payload });
    return { status: 201, data: { runId: run.id } satisfies ReportRunResponse };
  }

  const { runId, model, tokensIn, tokensOut, costUsd, latencyMs, payload } = body;
  const usage = { model, tokensIn, tokensOut, costUsd, latencyMs, payload };
  const outcome = body.action === "fail" ? { status: "failed" as const, error: body.error } : { status: body.status };
  const run = await endRun(runId, outcome, usage);
  if (!run) throw new ApiError(404, "unknown_run", `No run with id ${runId}.`);
  return { data: { runId: run.id } satisfies ReportRunResponse };
});
