import { eq, sql as dsql, sum } from "drizzle-orm";
import type { LanguageModel } from "ai";
import { AiBlockedError } from "@/lib/ai/call";
import type { FrontdeskCase } from "@/lib/contracts/evals";
import { db } from "@/lib/db/client";
import { type businesses, calendarEvents, evalResults, evalRuns, runs } from "@/lib/db/schema";
import { respond, stripRefs } from "@/lib/frontdesk/agent";
import { openConversation } from "@/lib/frontdesk/conversations";
import type { Embedder } from "@/lib/rag/embed";
import { type FrontdeskOutput, type FrontdeskScores, scoreFrontdeskCase } from "./frontdesk-score";

export type FrontdeskCaseResult = {
  caseId: string;
  passed: boolean;
  scores: FrontdeskScores | null;
  error?: string;
  costUsd: number;
  latencyMs: number;
};

export type FrontdeskTotals = {
  cases: number;
  completed: number;
  passed: number;
  errors: number;
  passRate: number;
  factsRate: number;
  toolsRate: number;
  citationRate: number;
  checksRate: number;
  costUsd: number;
  costPerCaseUsd: number;
  avgLatencyMs: number;
  stoppedReason?: "paused" | "spend_cap";
};

type Options = {
  cases: FrontdeskCase[];
  model: string;
  business: typeof businesses.$inferSelect;
  /** For tests: no Ollama, no OpenRouter. */
  embedder?: Embedder;
  modelFor?: (modelId: string) => LanguageModel;
  onCase?: (result: FrontdeskCaseResult, index: number) => void;
};

const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

/** AI cost of one eval conversation: every run its replies made. */
async function costOf(conversationId: string): Promise<number> {
  const [row] = await db.select({ total: sum(runs.costUsd) }).from(runs).where(dsql`${runs.payload}->>'conversationId' = ${conversationId}`);
  return Number(row?.total ?? 0);
}

/**
 * Runs every case through the front desk agent in-process (the same respond() the chat route uses), with one
 * model and no fallback, in `eval` conversations that stay out of the dashboard. Stops early, keeping what it
 * has, when the assistant is paused or the spending cap is reached.
 */
export async function runFrontdeskEval(options: Options): Promise<{ evalRunId: string; totals: FrontdeskTotals; results: FrontdeskCaseResult[] }> {
  const [evalRun] = await db.insert(evalRuns).values({ suite: "frontdesk", model: options.model }).returning();
  const evalRunId = evalRun!.id;
  const results: FrontdeskCaseResult[] = [];
  let stoppedReason: FrontdeskTotals["stoppedReason"];

  for (const [index, testCase] of options.cases.entries()) {
    const conversation = await openConversation(options.business.id, undefined, "eval");
    const started = Date.now();
    const output: FrontdeskOutput = { replies: [], toolsCalled: [], lastCitations: 0, flaggedReplies: 0 };
    let result: FrontdeskCaseResult;
    try {
      for (const turn of testCase.turns) {
        const { reply: pending } = await respond({
          business: options.business,
          conversation,
          text: turn,
          model: options.model,
          embedder: options.embedder,
          modelFor: options.modelFor,
        });
        const reply = await pending;
        if (!reply.message) throw new Error(reply.error ?? "no reply");
        output.replies.push(stripRefs(reply.message.content));
        output.toolsCalled.push(...reply.message.toolCalls.map((t) => t.toolName));
        output.lastCitations = reply.citations.length;
        if (reply.message.checkResult && !reply.message.checkResult.passed) output.flaggedReplies++;
      }
      const { passed, scores } = scoreFrontdeskCase(testCase, output);
      result = { caseId: testCase.id, passed, scores, costUsd: await costOf(conversation.id), latencyMs: Date.now() - started };
    } catch (err) {
      if (err instanceof AiBlockedError && err.reason !== "no_allowed_model") {
        stoppedReason = err.reason;
        break;
      }
      const error = err instanceof Error ? err.message : String(err);
      result = { caseId: testCase.id, passed: false, scores: null, error, costUsd: await costOf(conversation.id), latencyMs: Date.now() - started };
    } finally {
      // Eval bookings are scored from the tool output; dropping them keeps repeated runs from filling the eval slots.
      await db.delete(calendarEvents).where(eq(calendarEvents.conversationId, conversation.id));
    }

    await db.insert(evalResults).values({
      evalRunId,
      caseId: result.caseId,
      passed: result.passed,
      scores: (result.scores ?? { error: result.error }) as Record<string, unknown>,
      output: { conversationId: conversation.id, ...output, ...(result.error && { error: result.error }) },
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
    });
    results.push(result);
    options.onCase?.(result, index);
  }

  const scored = results.filter((r) => r.scores);
  const share = (ok: (s: FrontdeskScores) => boolean) => ratio(scored.filter((r) => ok(r.scores!)).length, results.length);
  const costUsd = results.reduce((total, r) => total + r.costUsd, 0);
  const totals: FrontdeskTotals = {
    cases: options.cases.length,
    completed: results.length,
    passed: results.filter((r) => r.passed).length,
    errors: results.length - scored.length,
    passRate: ratio(results.filter((r) => r.passed).length, results.length),
    factsRate: share((s) => s.mustInclude.ok && s.mustNotInclude.ok),
    toolsRate: share((s) => s.tools.ok),
    citationRate: share((s) => s.citations.ok),
    checksRate: share((s) => s.checks.ok),
    costUsd,
    costPerCaseUsd: ratio(costUsd, results.length),
    avgLatencyMs: Math.round(ratio(results.reduce((total, r) => total + r.latencyMs, 0), results.length)),
    ...(stoppedReason && { stoppedReason }),
  };
  await db.update(evalRuns).set({ finishedAt: new Date(), totals }).where(eq(evalRuns.id, evalRunId));
  return { evalRunId, totals, results };
}
