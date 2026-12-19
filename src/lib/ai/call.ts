import type { LanguageModel } from "ai";
import { and, gte, sql as dsql } from "drizzle-orm";
import { DEFAULT_FALLBACK_MODELS, DEFAULT_MODELS, type ModelJob } from "@/config/models";
import { db } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { getDisplayTimezone } from "@/lib/format";
import { logger } from "@/lib/logger";
import { endRun, type Run, startRun } from "@/lib/runs";
import { getSettings } from "@/lib/settings";
import { openRouterModel } from "./client";

export const AI_TIMEOUT_MS = 30_000;

/** Thrown before any model is called: the assistant is paused or today's spending cap is reached. */
export class AiBlockedError extends Error {
  constructor(readonly reason: "paused" | "spend_cap" | "no_allowed_model") {
    super(
      {
        paused: "The assistant is paused",
        spend_cap: "Today's AI spending cap is reached",
        no_allowed_model: "No configured model is allowed for this call",
      }[reason],
    );
  }
}

/** What every AI SDK result (generateText, generateObject…) carries that we log. */
type AiResult = {
  usage: { inputTokens?: number; outputTokens?: number };
  providerMetadata?: Record<string, Record<string, unknown> | undefined>;
};

/** Settings passed to the AI SDK call; spread them into generateText({ ...call, prompt }). */
export type CallSettings = { model: LanguageModel; timeout: number; maxRetries: number };

type Options = {
  job: ModelJob;
  kind: Run["kind"];
  /** True when the call can lead to sending something (drafts, replies): the pause switch then blocks it. */
  leadsToSending?: boolean;
  emailId?: string;
  payload?: Record<string, unknown>;
  /** Models this call may use (primary and fallback are skipped otherwise), e.g. "not the drafter's provider". */
  canUse?: (modelId: string) => boolean;
  /** For tests: build the model from an id. Defaults to OpenRouter. */
  modelFor?: (modelId: string) => LanguageModel;
};

/** USD spent on AI today (calendar day in the business timezone). */
export async function spentTodayUsd(): Promise<number> {
  const tz = await getDisplayTimezone();
  const [row] = await db
    .select({ total: dsql<string | null>`sum(${runs.costUsd})` })
    .from(runs)
    .where(and(gte(runs.createdAt, dsql`(date_trunc('day', now() at time zone ${tz}) at time zone ${tz})`)));
  return Number(row?.total ?? 0);
}

export const costOf = (result: Pick<AiResult, "providerMetadata">) => {
  const cost = (result.providerMetadata?.openrouter?.usage as { cost?: unknown } | undefined)?.cost;
  return typeof cost === "number" ? cost : undefined;
};

/**
 * The one way Next.js calls a model: checks the pause switch and spending cap, logs a run (tokens, cost,
 * latency), applies a timeout, and retries once on the job's fallback model when the primary errors.
 */
/**
 * The checks every Next.js model call makes first (pause switch, spending cap), then the job's primary and
 * fallback model. A `model` override (evals) is used alone, with no fallback (DECISIONS D31).
 */
export async function pickModels(options: {
  job: ModelJob;
  leadsToSending?: boolean;
  canUse?: (modelId: string) => boolean;
  model?: string;
}): Promise<{ primary: string; fallback?: string }> {
  const settings = await getSettings();
  if (options.leadsToSending && settings.assistantPaused) throw new AiBlockedError("paused");
  if ((await spentTodayUsd()) >= settings.dailySpendCapUsd) throw new AiBlockedError("spend_cap");
  if (options.model) return { primary: options.model };

  const configured = settings.models[options.job] ?? DEFAULT_MODELS[options.job];
  if (!configured) throw new Error(`No model set for job ${options.job}`);
  const [primary, fallback] = [configured, settings.fallbackModels[options.job] ?? DEFAULT_FALLBACK_MODELS[options.job]]
    .filter((m): m is string => Boolean(m))
    .filter((m, i, all) => all.indexOf(m) === i)
    .filter((m) => options.canUse?.(m) ?? true);
  if (!primary) throw new AiBlockedError("no_allowed_model");
  return { primary, fallback };
}

export async function aiCall<T extends AiResult>(options: Options, run: (call: CallSettings) => Promise<T>): Promise<T> {
  const { primary, fallback } = await pickModels(options);
  const modelFor = options.modelFor ?? openRouterModel;

  const attempt = async (modelId: string, payload: Record<string, unknown> | undefined) => {
    const record = await startRun({
      kind: options.kind,
      source: "nextjs",
      model: modelId,
      emailId: options.emailId,
      payload,
    });
    const started = Date.now();
    try {
      const result = await run({ model: modelFor(modelId), timeout: AI_TIMEOUT_MS, maxRetries: 1 });
      await endRun(
        record.id,
        { status: "succeeded" },
        {
          tokensIn: result.usage.inputTokens,
          tokensOut: result.usage.outputTokens,
          costUsd: costOf(result),
          latencyMs: Date.now() - started,
        },
      );
      return result;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await endRun(record.id, { status: "failed", error }, { latencyMs: Date.now() - started });
      throw err;
    }
  };

  try {
    return await attempt(primary, options.payload);
  } catch (err) {
    if (!fallback) throw err;
    logger.warn({ err, job: options.job, primary, fallback }, "primary model failed; trying fallback");
    return attempt(fallback, { ...options.payload, fallbackFrom: primary });
  }
}
