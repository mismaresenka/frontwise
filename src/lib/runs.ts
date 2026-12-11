import { eq } from "drizzle-orm";
import { computeCost } from "@/config/models";
import { db } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";

type NewRun = typeof runs.$inferInsert;
export type Run = typeof runs.$inferSelect;

type Usage = {
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  latencyMs?: number;
  payload?: Record<string, unknown>;
};

export async function startRun(values: Pick<NewRun, "kind" | "source"> & Partial<NewRun>): Promise<Run> {
  const [run] = await db.insert(runs).values(values).returning();
  if (!run) throw new Error("insert into runs returned no row");
  return run;
}

/** Finishes or fails a run; returns null if the run doesn't exist. Cost: reported, else price table, else null. */
export async function endRun(
  runId: string,
  outcome: { status: "succeeded" | "skipped" } | { status: "failed"; error: string },
  usage: Usage = {},
): Promise<Run | null> {
  const [existing] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!existing) return null;

  const model = usage.model ?? existing.model;
  const tokensIn = usage.tokensIn ?? existing.tokensIn;
  const tokensOut = usage.tokensOut ?? existing.tokensOut;
  const [run] = await db
    .update(runs)
    .set({
      status: outcome.status,
      error: outcome.status === "failed" ? outcome.error : null,
      model,
      tokensIn,
      tokensOut,
      costUsd: computeCost({ model, tokensIn, tokensOut, reportedCostUsd: usage.costUsd }),
      latencyMs: usage.latencyMs ?? Date.now() - existing.createdAt.getTime(),
      payload: usage.payload ?? existing.payload,
    })
    .where(eq(runs.id, runId))
    .returning();
  return run ?? null;
}
