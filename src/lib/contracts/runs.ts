import { z } from "zod";
import { runKind, runSource } from "@/lib/db/schema";

const usage = {
  model: z.string().min(1).optional(),
  tokensIn: z.int().nonnegative().optional(),
  tokensOut: z.int().nonnegative().optional(),
  /** Cost reported by OpenRouter; when absent, cost is computed from the price table. */
  costUsd: z.number().nonnegative().optional(),
  /** Defaults to the time since the run started. */
  latencyMs: z.int().nonnegative().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
};

/** POST /api/internal/runs — every n8n workflow reports start, then finish or fail. */
export const reportRunRequest = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    kind: z.enum(runKind.enumValues),
    source: z.enum(runSource.enumValues).default("n8n"),
    /** n8n execution id */
    externalId: z.string().optional(),
    emailId: z.uuid().optional(),
    model: usage.model,
    payload: usage.payload,
  }),
  z.object({
    action: z.literal("finish"),
    runId: z.uuid(),
    status: z.enum(["succeeded", "skipped"]).default("succeeded"),
    ...usage,
  }),
  z.object({
    action: z.literal("fail"),
    runId: z.uuid(),
    error: z.string().min(1),
    ...usage,
  }),
]);
export type ReportRunRequest = z.input<typeof reportRunRequest>;

export const reportRunResponse = z.object({ runId: z.uuid() });
export type ReportRunResponse = z.infer<typeof reportRunResponse>;
