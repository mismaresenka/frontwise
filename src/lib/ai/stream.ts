import type { LanguageModel, StepResult, ToolSet } from "ai";
import type { ModelJob } from "@/config/models";
import { logger } from "@/lib/logger";
import { endRun, type Run, startRun } from "@/lib/runs";
import { AI_TIMEOUT_MS, costOf, pickModels } from "./call";
import { openRouterModel } from "./client";

type ModelV4 = Extract<LanguageModel, { specificationVersion: "v4" }>;

/** Spread into streamText({ ...call, ... }). onError records why a stream failed; streamText never throws. */
export type StreamSettings = {
  model: LanguageModel;
  timeout: { totalMs: number };
  maxRetries: number;
  onError: (event: { error: unknown }) => void;
};

/** The part of a streamText result aiStream needs: it drains the stream and reads the finished steps. */
type Streaming<TOOLS extends ToolSet> = {
  consumeStream: () => PromiseLike<void>;
  steps: PromiseLike<StepResult<TOOLS>[]>;
};

export type StreamEnd<TOOLS extends ToolSet> =
  | { ok: true; model: string; runId: string; steps: StepResult<TOOLS>[]; error?: string }
  | { ok: false; model: string; runId: string; error: string };

type Options = {
  job: ModelJob;
  kind: Run["kind"];
  /** Evals: this model only, with no fallback (DECISIONS D31). */
  model?: string;
  payload?: Record<string, unknown>;
  /** For tests: build the model from an id. Defaults to OpenRouter. */
  modelFor?: (modelId: string) => LanguageModel;
};

// A whole reply, tool calls included. Longer than aiCall's 30 s because a reply can take several steps.
export const STREAM_TIMEOUT_MS = 2 * AI_TIMEOUT_MS;

/**
 * One model that streams from the primary and switches to the fallback (and stays there) when the primary's
 * request fails before its first chunk. Once a stream has started, an error ends the reply instead: the
 * visitor already saw part of it (DECISIONS D35).
 */
function withFallback(primary: ModelV4, fallback: ModelV4 | undefined, onSwitch: (err: unknown) => void): ModelV4 {
  let active = primary;
  return {
    specificationVersion: "v4",
    provider: primary.provider,
    modelId: primary.modelId,
    supportedUrls: primary.supportedUrls,
    doGenerate: (options) => active.doGenerate(options),
    async doStream(options) {
      try {
        return await active.doStream(options);
      } catch (err) {
        if (!fallback || active === fallback) throw err;
        onSwitch(err);
        active = fallback;
        return active.doStream(options);
      }
    },
  };
}

const asV4 = (model: LanguageModel): ModelV4 => {
  if (typeof model === "string" || model.specificationVersion !== "v4") throw new Error("aiStream needs a v4 language model");
  return model;
};

/**
 * The streaming counterpart to aiCall(): checks the pause switch and the spending cap, starts one run, falls
 * back before the first chunk, and ends the run with tokens, cost and latency when the stream finishes or
 * fails. It drains the stream itself, so a visitor closing the tab still finishes the run and its cost.
 */
export async function aiStream<TOOLS extends ToolSet, R extends Streaming<TOOLS>>(
  options: Options,
  start: (call: StreamSettings) => R,
): Promise<{ result: R; ended: Promise<StreamEnd<TOOLS>> }> {
  const { primary, fallback } = await pickModels({ job: options.job, model: options.model, leadsToSending: true });
  const modelFor = options.modelFor ?? openRouterModel;
  let used = primary;
  let failure: unknown;

  const model = withFallback(asV4(modelFor(primary)), fallback ? asV4(modelFor(fallback)) : undefined, (err) => {
    logger.warn({ err, job: options.job, primary, fallback }, "primary model failed before streaming; using the fallback");
    used = fallback!;
  });
  const run = await startRun({ kind: options.kind, source: "nextjs", model: primary, payload: options.payload });
  const started = Date.now();

  const result = start({
    model,
    timeout: { totalMs: STREAM_TIMEOUT_MS },
    maxRetries: 0, // the fallback is the retry; a retried stream would bill twice
    onError: ({ error }) => {
      failure ??= error;
    },
  });

  const ended = (async (): Promise<StreamEnd<TOOLS>> => {
    await result.consumeStream();
    const payload = { ...options.payload, ...(used !== primary && { fallbackFrom: primary }) };
    const error = failure === undefined ? undefined : failure instanceof Error ? failure.message : String(failure);
    try {
      const steps = await result.steps;
      const sum = (pick: (s: StepResult<TOOLS>) => number | undefined) =>
        steps.reduce<number | undefined>((total, s) => (pick(s) === undefined ? total : (total ?? 0) + pick(s)!), undefined);
      const reported = steps.map((s) => costOf(s));
      await endRun(run.id, error ? { status: "failed", error } : { status: "succeeded" }, {
        model: used,
        tokensIn: sum((s) => s.usage.inputTokens),
        tokensOut: sum((s) => s.usage.outputTokens),
        // Only when every step reported its cost; otherwise endRun prices the tokens from the table.
        costUsd: reported.every((c) => c !== undefined) ? reported.reduce((a, b) => a! + b!, 0) : undefined,
        latencyMs: Date.now() - started,
        payload,
      });
      return { ok: true, model: used, runId: run.id, steps, ...(error && { error }) };
    } catch (err) {
      const message = error ?? (err instanceof Error ? err.message : String(err));
      await endRun(run.id, { status: "failed", error: message }, { model: used, latencyMs: Date.now() - started, payload });
      return { ok: false, model: used, runId: run.id, error: message };
    }
  })();

  return { result, ended };
}
