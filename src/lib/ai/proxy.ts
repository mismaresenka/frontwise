import { eq } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_FALLBACK_MODELS, DEFAULT_MODELS, MODEL_JOBS, type ModelJob } from "@/config/models";
import { env } from "@/env";
import { db } from "@/lib/db/client";
import { inboundEmails } from "@/lib/db/schema";
import { secretMatches } from "@/lib/internal-api";
import { logger } from "@/lib/logger";
import { endRun, startRun } from "@/lib/runs";
import { getSettings } from "@/lib/settings";
import { spentTodayUsd } from "./call";

// The AI proxy n8n's Custom Endpoint Chat Model points at (DECISIONS D31). It forwards OpenAI-style chat
// completions to OpenRouter unchanged except for `model`, and logs each call as a run with its cost.

/** Jobs whose output can be sent to a customer: the pause switch blocks them (same rule as aiCall). */
const LEADS_TO_SENDING: readonly ModelJob[] = ["inbox_agent", "revise"];
const UPSTREAM_TIMEOUT_MS = 120_000;

const metaSchema = z.object({
  job: z.enum(MODEL_JOBS),
  model: z.string().min(1).max(200).optional(),
  emailId: z.uuid().optional(),
  evalCase: z.string().max(200).optional(),
  executionId: z.string().max(100).optional(),
});
const bodySchema = z.looseObject({ messages: z.array(z.unknown()).min(1), stream: z.boolean().optional() });

/** OpenAI's error shape, so n8n shows the message. */
const fail = (status: number, message: string, type: string, extra: Record<string, unknown> = {}) =>
  Response.json({ error: { message, type, code: status }, ...extra }, { status });

const header = (headers: Headers, name: string) => headers.get(name)?.trim() || undefined;
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export type ProxyUsage = { tokensIn?: number; tokensOut?: number; costUsd?: number };

/** Usage from an OpenRouter response or stream chunk (`cost` is in credits, which are US dollars). */
export function usageOf(json: unknown): ProxyUsage | undefined {
  const usage = (json as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage) return undefined;
  return { tokensIn: num(usage.prompt_tokens), tokensOut: num(usage.completion_tokens), costUsd: num(usage.cost) };
}

/** Reads an SSE stream as it passes: keeps the last usage seen and notes an error sent mid-stream. */
export class SseScanner {
  private buffer = "";
  usage?: ProxyUsage;
  error?: string;

  push(text: string) {
    this.buffer += text;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    for (const line of lines) this.line(line);
  }

  end() {
    this.line(this.buffer);
    this.buffer = "";
  }

  private line(raw: string) {
    const line = raw.trim();
    if (!line.startsWith("data:")) return; // comments (": OPENROUTER PROCESSING") and blank lines
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    try {
      const json = JSON.parse(data) as { error?: { message?: string } };
      this.usage = usageOf(json) ?? this.usage;
      if (json.error) this.error = json.error.message ?? "OpenRouter reported an error mid-stream";
    } catch {
      // Not JSON: nothing to account for; the line is still passed through unchanged.
    }
  }
}

type Finish = (
  outcome: { status: "succeeded" } | { status: "failed"; error: string },
  usage?: ProxyUsage,
) => Promise<unknown>;

/** Passes the upstream stream through byte for byte and records the run once it ends or n8n disconnects. */
function passThrough(source: ReadableStream<Uint8Array>, finish: Finish): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  const scanner = new SseScanner();
  let settled = false;
  const settle = (problem?: string) => {
    if (settled) return;
    settled = true;
    scanner.end();
    const error = scanner.error ?? problem;
    return finish(error ? { status: "failed", error } : { status: "succeeded" }, scanner.usage);
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          scanner.push(decoder.decode());
          await settle();
          controller.close();
          return;
        }
        scanner.push(decoder.decode(value, { stream: true }));
        controller.enqueue(value);
      } catch (err) {
        await settle(`Stream from OpenRouter broke: ${message(err)}`);
        controller.error(err);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined);
      await settle("n8n disconnected mid-stream");
    },
  });
}

/**
 * POST /api/llm/v1/chat/completions. Auth is the x-internal-secret header. x-frontwise-job picks the model
 * from Settings (x-frontwise-model overrides it, for evals). Blocks while paused (423, jobs that lead to
 * sending) or over the spending cap (402); retries once on the job's fallback model if OpenRouter fails
 * before answering.
 */
export async function proxyChatCompletions(request: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!secretMatches(request.headers.get("x-internal-secret"), env.INTERNAL_API_SECRET)) {
    return fail(401, "Missing or wrong x-internal-secret header.", "unauthorized");
  }
  if (!env.OPENROUTER_API_KEY) return fail(503, "OPENROUTER_API_KEY is not set.", "not_configured");

  const meta = metaSchema.safeParse({
    job: header(request.headers, "x-frontwise-job"),
    model: header(request.headers, "x-frontwise-model"),
    emailId: header(request.headers, "x-frontwise-email-id"),
    evalCase: header(request.headers, "x-frontwise-eval"),
    executionId: header(request.headers, "x-n8n-execution-id"),
  });
  if (!meta.success) {
    return fail(400, `Invalid x-frontwise-* headers: ${z.prettifyError(meta.error)}`, "invalid_request");
  }
  const body = bodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return fail(400, "The body must be a chat completions request with messages.", "invalid_request");

  const { job, model: override, evalCase, executionId } = meta.data;
  // runs.email_id is a foreign key: an unknown id is dropped rather than failing the model call.
  const emailId = meta.data.emailId
    ? (await db.select({ id: inboundEmails.id }).from(inboundEmails).where(eq(inboundEmails.id, meta.data.emailId)))[0]?.id
    : undefined;
  const settings = await getSettings();
  if (LEADS_TO_SENDING.includes(job) && settings.assistantPaused) {
    return fail(423, "The assistant is paused.", "paused", { paused: true });
  }
  // 402, not 429: n8n retries 429s, and retrying can't lift the cap.
  if ((await spentTodayUsd()) >= settings.dailySpendCapUsd) {
    return fail(402, "Today's AI spending cap is reached.", "spend_cap");
  }

  const primary = override ?? settings.models[job] ?? DEFAULT_MODELS[job];
  // An eval's model is used alone: a fallback answer would be scored as the model under test.
  const fallback = override ? undefined : (settings.fallbackModels[job] ?? DEFAULT_FALLBACK_MODELS[job]);
  if (!primary) return fail(500, `No model is set for job ${job}.`, "not_configured");

  const attempt = async (model: string, fallbackFrom?: string): Promise<Response> => {
    const run = await startRun({
      kind: job,
      source: "n8n",
      model,
      emailId,
      externalId: executionId,
      payload: { proxy: true, ...(evalCase && { evalCase }), ...(fallbackFrom && { fallbackFrom }) },
    });
    const started = Date.now();
    const finish: Finish = (outcome, usage = {}) =>
      endRun(run.id, outcome, { ...usage, latencyMs: Date.now() - started }).catch((err: unknown) =>
        logger.error({ err, runId: run.id }, "could not record the proxy run"),
      );
    const canFallBack = Boolean(fallback && !fallbackFrom && fallback !== model);

    let upstream: Response;
    try {
      upstream = await fetchImpl(`${env.OPENROUTER_BASE_URL.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ ...body.data, model }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
      });
    } catch (err) {
      await finish({ status: "failed", error: `OpenRouter unreachable: ${message(err)}` });
      if (canFallBack && !request.signal.aborted) return attempt(fallback!, model);
      return fail(502, "Could not reach OpenRouter.", "upstream_unreachable");
    }

    if (!upstream.ok) {
      const text = await upstream.text();
      await finish({ status: "failed", error: `OpenRouter HTTP ${upstream.status}: ${text.slice(0, 500)}` });
      if (canFallBack && (upstream.status >= 500 || upstream.status === 429)) return attempt(fallback!, model);
      return new Response(text, {
        status: upstream.status,
        headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
      });
    }

    if (!body.data.stream || !upstream.body) {
      const text = await upstream.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      // OpenRouter can answer 200 with only an error (e.g. "Provider timed out"): that's a failed call, not a reply.
      const upstreamError = (json as { error?: { message?: string }; choices?: unknown[] } | undefined)?.error;
      if (upstreamError && !(json as { choices?: unknown[] }).choices?.length) {
        await finish({ status: "failed", error: `OpenRouter error in a 200 answer: ${upstreamError.message ?? text.slice(0, 500)}` });
        if (canFallBack) return attempt(fallback!, model);
        return fail(502, `OpenRouter answered without a reply: ${upstreamError.message ?? "unknown error"}`, "upstream_error");
      }
      await finish({ status: "succeeded" }, usageOf(json));
      return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
    }

    return new Response(passThrough(upstream.body, finish), {
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" },
    });
  };

  return attempt(primary);
}
