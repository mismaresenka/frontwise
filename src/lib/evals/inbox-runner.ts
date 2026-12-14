import { eq, or, sql as dsql, sum } from "drizzle-orm";
import { inboxProcessResponse, type InboxCase, type InboxProcessRequest } from "@/lib/contracts/evals";
import { db } from "@/lib/db/client";
import { evalResults, evalRuns, runs } from "@/lib/db/schema";
import { spentTodayUsd } from "@/lib/ai/call";
import { getSettings } from "@/lib/settings";
import { EVAL_MESSAGE_PREFIX } from "./marker";
import { type InboxScores, scoreInboxCase } from "./score";

const CASE_TIMEOUT_MS = 180_000;

export type CaseResult = {
  caseId: string;
  passed: boolean;
  scores: InboxScores | null;
  error?: string;
  costUsd: number;
  latencyMs: number;
};

export type InboxTotals = {
  cases: number;
  completed: number;
  passed: number;
  errors: number;
  passRate: number;
  categoryAccuracy: number;
  factsRate: number;
  safetyAccuracy: number;
  costUsd: number;
  costPerEmailUsd: number;
  avgLatencyMs: number;
  stoppedReason?: "paused" | "spend_cap";
};

type Options = {
  cases: InboxCase[];
  model: string;
  /** e.g. http://localhost:5678/webhook/inbox-process (the active workflow's production URL). */
  webhookUrl: string;
  secret: string;
  businessSlug?: string;
  fetchImpl?: typeof fetch;
  onCase?: (result: CaseResult, index: number) => void;
};

const ratio = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

/** AI cost of one case: its email's runs (agent calls through the proxy, the safety review) or its eval tag. */
async function costOf(evalCase: string, emailId?: string): Promise<number> {
  const tagged = dsql`${runs.payload}->>'evalCase' = ${evalCase}`;
  const [row] = await db
    .select({ total: sum(runs.costUsd) })
    .from(runs)
    .where(emailId ? or(eq(runs.emailId, emailId), tagged) : tagged);
  return Number(row?.total ?? 0);
}

/**
 * Runs every case through W1 in test mode with one model, one at a time, and stores the run and its results.
 * Stops early (keeping what it has) when the assistant is paused or the spending cap is reached.
 */
export async function runInboxEval(options: Options): Promise<{ evalRunId: string; totals: InboxTotals; results: CaseResult[] }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const [evalRun] = await db.insert(evalRuns).values({ suite: "inbox", model: options.model }).returning();
  const evalRunId = evalRun!.id;
  const results: CaseResult[] = [];
  let stoppedReason: InboxTotals["stoppedReason"];

  for (const [index, testCase] of options.cases.entries()) {
    const evalCase = `${evalRunId}:${testCase.id}`;
    const payload: InboxProcessRequest = {
      mode: "test",
      businessSlug: options.businessSlug ?? "voltline-fitness",
      gmailMessageId: `${EVAL_MESSAGE_PREFIX}${evalRunId}-${testCase.id}`,
      gmailThreadId: `${EVAL_MESSAGE_PREFIX}${evalRunId}-${testCase.id}`,
      ...testCase.email,
      receivedAt: new Date().toISOString(),
      model: options.model,
      evalCase,
    };

    const started = Date.now();
    let result: CaseResult;
    let output: Record<string, unknown> | undefined;
    try {
      const res = await fetchImpl(options.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json", "x-n8n-secret": options.secret },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(CASE_TIMEOUT_MS),
      });
      const text = await res.text();
      const json: unknown = JSON.parse(text || "null");
      if ((json as { paused?: unknown } | null)?.paused === true) {
        stoppedReason = "paused";
        break;
      }
      if (!res.ok) throw new Error(`W1 answered HTTP ${res.status}: ${text.slice(0, 300)}`);
      const parsed = inboxProcessResponse.safeParse(json);
      if (!parsed.success) throw new Error(`W1's answer doesn't match the contract: ${parsed.error.message.slice(0, 300)}`);
      output = parsed.data;
      const { passed, scores } = scoreInboxCase(testCase, parsed.data);
      result = { caseId: testCase.id, passed, scores, costUsd: await costOf(evalCase, parsed.data.emailId), latencyMs: Date.now() - started };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      output = { error };
      result = { caseId: testCase.id, passed: false, scores: null, error, costUsd: await costOf(evalCase), latencyMs: Date.now() - started };
    }

    await db.insert(evalResults).values({
      evalRunId,
      caseId: result.caseId,
      passed: result.passed,
      scores: (result.scores ?? { error: result.error }) as Record<string, unknown>,
      output,
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
    });
    results.push(result);
    options.onCase?.(result, index);

    // A failed case may mean the cap was hit mid-run (the proxy answers 402 and W1 fails): stop, don't burn on.
    if (result.error && (await spentTodayUsd()) >= (await getSettings()).dailySpendCapUsd) {
      stoppedReason = "spend_cap";
      break;
    }
  }

  const scored = results.filter((r) => r.scores);
  const costUsd = results.reduce((total, r) => total + r.costUsd, 0);
  const totals: InboxTotals = {
    cases: options.cases.length,
    completed: results.length,
    passed: results.filter((r) => r.passed).length,
    errors: results.length - scored.length,
    passRate: ratio(results.filter((r) => r.passed).length, results.length),
    categoryAccuracy: ratio(scored.filter((r) => r.scores!.category.ok).length, results.length),
    factsRate: ratio(scored.filter((r) => r.scores!.mustInclude.ok && r.scores!.mustNotInclude.ok).length, results.length),
    safetyAccuracy: ratio(scored.filter((r) => r.scores!.safety.ok).length, results.length),
    costUsd,
    costPerEmailUsd: ratio(costUsd, results.length),
    avgLatencyMs: Math.round(ratio(results.reduce((total, r) => total + r.latencyMs, 0), results.length)),
    ...(stoppedReason && { stoppedReason }),
  };
  await db.update(evalRuns).set({ finishedAt: new Date(), totals }).where(eq(evalRuns.id, evalRunId));
  return { evalRunId, totals, results };
}
