# Phase 5: Reliability, evals and the failure switch

Branch: `phase-5-reliability-evals` · Status: **built 2026-12-15**, waiting for review. Approved 2026-12-13 ("go with your recommendations, A for both"): Q1 A, Q2 A

Open question 3 in BUILD_PLAN §13 was answered on 2026-12-13: **build the AI proxy** (option A).

## Goal

Failures become visible and recoverable, every model call is metered and capped, and AI quality is measured.
The pieces (BUILD_PLAN §9, Phase 5):
- jobs that fail after their final retry are alerted and can be retried
- an AI proxy for n8n
- the inbox eval runner and the Evals page
- a failure switch for the recording
- the Overview page

**Done when**
- `pnpm eval:inbox` runs against at least two models, and the Evals page shows the comparison.
- Turning on a fault shows retries, a failed run, a Telegram alert and a successful manual retry.

## What I'll build

1. **AI proxy: `POST /api/llm/v1/chat/completions` (OpenAI-compatible)**
   - **n8n setup.** n8n connects through the **Custom Endpoint Chat Model** node, available from n8n 3.4.0; Compose pins 3.6.2. Its *Custom Model Endpoint* credential needs:
     - Base URL `http://host.docker.internal:3000/api/llm/v1`
     - Authentication set to **API Key in Header**, with header name `x-internal-secret`
   - **Auth.** `/api/llm/*` sits outside `/api/internal/*`, so the route runs the same secret check itself. A request without the secret gets 401.
   - **Which model runs.** The node's **Headers** send `x-frontwise-job` (for example `inbox_agent`). The proxy then:
     - picks the model from `app_settings.models` for that job
     - overwrites `model` in the body
     - honours an optional `x-frontwise-model` override, which evals use (Q2)
   - **Pass-through.** The rest of the body is forwarded unchanged. OpenRouter now returns usage and cost on every response by default, so nothing has to be added.
   - **Streaming.** With `stream: true`, the SSE stream is piped through as it arrives. The proxy reads a copy and takes `usage` from the final chunk, which OpenRouter sends just before `[DONE]`. Keep-alive comment lines (`: OPENROUTER PROCESSING`) are passed through too.
   - **Run logging.** Each call becomes one `runs` row:
     - source `n8n`
     - kind from the job header
     - `external_id` from `x-n8n-execution-id`, which n8n sends by default
     - `email_id` from `x-frontwise-email-id`
     - model, tokens, cost, latency
     - the eval case from `x-frontwise-eval`
     - If OpenRouter reports no cost, the cost comes from `computeCost`.
   - **Guards.** These reuse `getSettings()` and `spentTodayUsd()`. Errors use OpenAI's error format so n8n shows a readable message.
     - **Pause:** returns 423 `{ paused: true }`, the same as `/api/internal`, for jobs that lead to sending (`inbox_agent`, `revise`). It matches what `aiCall` does: the morning briefing still runs while the assistant is paused.
     - **Spending cap:** returns 402 for every job. That deliberately isn't 429, so n8n's retry-on-fail doesn't hammer the cap.
   - **Fallback.** If OpenRouter errors *before* the first byte, the proxy retries once on the job's fallback model. Once streaming has started it doesn't switch models: an error mid-stream is passed through and the run is marked failed.
2. **Failed after the final retry (worker jobs)**
   - The worker reads each job's `retryCount` (pg-boss `includeMetadata`). When the last attempt throws, the worker records a failed run and queues an alert.
     - The run gets source `worker`, a new kind `worker_job`, and the payload `{ queue, data }`.
     - The alert gets an `alerts` row plus an `alerts.notify` job.
   - Earlier failures stay quiet retries, logged with pino.
   - I'll use the dead-letter queue instead if pg-boss's docs say that's the reliable way.
   - **Retry from the Runs page.** A failed `worker` run re-queues `data` on its original queue. A failed `n8n` run still calls the `retry-run` webhook. The new run records `retryOf`, as it does today.
3. **Failure switch (`app_settings.fault_injection`)**
   - Settings shows three toggles: `knowledge_search`, `check_draft` and `telegram_send`. They only appear and only work when `NODE_ENV !== "production"`.
   - `knowledge_search` and `check_draft` make those endpoints return 503. n8n then retries them, and W7 reports the failure to `/alerts`.
   - `telegram_send` makes the `telegram.send` job throw before it calls Telegram, so the job retries (5s → 80s) and then fails for good.
     - `alerts.notify` is **not** affected, so the Telegram alert about the failure still arrives.
   - A fault stays on until you switch it off, so you can show "turn it off, press Retry, it works."
   - Each injected failure says "injected fault" in its error text, so the dashboard never presents it as a real outage.
4. **Eval runner: `pnpm eval:inbox --model <id> [--model <id2>]`**
   - Reads `evals/inbox.jsonl`: 30 fictional Voltline Fitness emails, each with:
     - the expected category
     - `mustInclude` and `mustNotInclude` facts
     - the expected safety verdict
   - The set includes an angry customer, a refund request, a price that isn't in the documents, a reply in another language, a request for another member's details, and spam.
   - Each case goes to the `inbox-process` webhook with `mode: "test"`, the model and `evalCase: "<evalRunId>:<caseId>"`. W1 forwards the model and the case to the proxy as headers.
   - **Scores per case:**
     - category correct
     - every `mustInclude` fact present and no `mustNotInclude` fact present (normalized like safety rule 3)
     - safety verdict as expected
   - **Cost and latency** come from the proxy runs tagged with that case.
   - Results are written to `eval_runs` and `eval_results`, and to `evals/results/<date>-<model>.json` with a Markdown summary.
   - Cases run one at a time. If the pause switch is on, or the spending cap is hit, the run stops with a clear message and keeps the partial results.
5. **Evals page**
   - A list of past runs (suite, model, date, accuracy, pass rate).
   - A run detail page showing each case: pass or fail, scores and output.
   - Side-by-side comparison of two runs: the scores, cost per email, average latency, and the cases where they differ.
6. **Overview page**
   - Today's emails received, drafts awaiting approval, sent, held, failed runs and AI spend.
   - It reuses `assistantStatus()` from `src/lib/inbox/status.ts` (the `/status` numbers) and adds the failed-run count.
7. **W1 support (found while writing the W1 checklist)**
   - `GET /api/internal/prompts/:name?businessSlug=…` fills `{{businessName}}` and `{{emailSignature}}`, so W1 gets the exact signature that safety rule 5 checks.
   - `check-draft`'s `model` becomes optional. Without it, the drafting model is the one the proxy actually used for that email (the latest succeeded `inbox_agent` or `revise` run with that `email_id`), fallback included. That run is needed because n8n can't see which model the proxy chose.
   - `inbox-agent.md` (new prompt version): `create_task` is no longer a tool. Tasks come only from `proposedActions`, and W1 creates them after the agent in live mode, so an eval never creates a real Google task.
   - `POST /alerts` with an `executionId` also marks the matching still-`started` run (same `external_id`) as `failed` with the alert's error. W7 can't know W1's `runId`, so without this a crashed run stays `started` forever.
   - The `inbox-process` payload and response get zod schemas in `src/lib/contracts/evals.ts`. The step-by-step W1 checklist lives in `docs/CONTRACTS.md`.
8. **Pause and limits audit**
   - Every place they apply gets a test: the internal endpoints that lead to sending, the proxy, approve and send, and the worker's `approval.decided`.
   - Any gaps get fixed.
9. **Tests.** Vitest and msw; no real OpenRouter, n8n or Telegram.
   - **Proxy:** auth, model choice and override, JSON and streamed pass-through, usage from the last chunk, cost fallback, pause, spending cap, fallback before the first byte but not after.
   - **Worker:** final failure produces a failed run and an alert; Retry re-queues the job.
   - **Fault switch:** each fault, and that it's ignored in production.
   - **Eval scoring**, and the runner against a mocked `inbox-process`.
   - **Overview numbers.**

## Open questions

### Q1. W1 doesn't exist yet. Who builds it, and when?
`pnpm eval:inbox` sends its cases to the `inbox-process` webhook in W1 test mode. n8n isn't set up yet: `N8N_BASE_URL` is unset and `n8n/workflows/` is empty. So the done-when, "runs against two models", needs W1 working.

- **A.** You build W1 during this phase, including test mode and the proxy credential. I build and test everything on the Next.js side against a mocked webhook, and I add a step-by-step W1 build checklist to `docs/CONTRACTS.md`. The real two-model run happens once W1 works.
  - The evals measure the real agent, as the plan intends.
  - The phase can't be fully closed until W1 is built.
- B. The same as A, plus a local `--driver direct` mode: Next.js runs the inbox prompt itself (knowledge search, then draft, then check-draft) so scores exist without n8n.
  - You get numbers today.
  - But it measures a copy of the agent that can drift from W1, and the agent logic gets duplicated.
- C. Close Phase 5 with the runner tested only against mocks, and move the real two-model run to when W1 exists.
  - That bends this phase's done-when.

**Recommendation: A.** Evals that measure something other than the real agent are misleading in a portfolio.

### Q2. How does `--model` reach the model call inside n8n?
The docs don't say whether the Custom Endpoint node's Model field accepts an expression. Its Headers field does, with one value per run.

- **A.** W1 copies `model` from the webhook payload into an `x-frontwise-model` header, and the proxy uses it instead of the setting. Normal Gmail runs leave it empty, so `app_settings.models` decides.
  - Model choice stays a Settings value without editing n8n.
  - The proxy enforces it, so a typo in n8n can't silently pick a model.
- B. W1 sets the node's Model field to an expression (the payload model or the setting), and the proxy passes it through.
  - The proxy stays simpler.
  - It depends on an undocumented feature, and n8n has to fetch `/settings` for the model on every run.

**Recommendation: A.**

## Decided without asking (tell me if you disagree)

- **The proxy doesn't translate formats.** Only `model` is rewritten. Tool calls and response formats pass through as they are, so whatever the n8n agent sends, OpenRouter sees.
- **Chat Completions only.** The node's Responses API option stays off, and `/api/llm/v1/responses` isn't built.
- **Default comparison: `x-ai/grok-4.3` against `x-ai/grok-4.7`.** BUILD_PLAN §3 prices both. 30 emails per model costs cents. Eval calls count toward the daily spending cap, so they're real spend.
- **`runs.kind` gains `worker_job`.** That's a migration that adds the enum value, and the Runs filter gets it too.
- **The disconnect rule.** If n8n disconnects mid-stream, the proxy cancels the OpenRouter request and records the run with whatever usage it saw. OpenRouter may still bill the full answer for some providers, which its docs say.
- **No new environment variables.** The proxy uses `INTERNAL_API_SECRET`, `OPENROUTER_API_KEY` and `OPENROUTER_BASE_URL`, which already exist.

## Out of scope

- The n8n workflows themselves (W1–W7 and the proxy credential). You build them in the editor; I document the settings.
- `pnpm eval:frontdesk` (Phase 6).
- Fault injection for steps beyond the three in BUILD_PLAN.

## Files I'll touch

- **New:**
  - `src/app/api/llm/v1/chat/completions/route.ts`
  - `src/lib/ai/proxy.ts`, with the guards, model choice, stream tee and usage parsing
  - `src/lib/faults.ts`
  - `src/worker/failures.ts`
  - `evals/inbox.jsonl`
  - `evals/run.ts`
  - `evals/score.ts`
  - `src/lib/evals/*`, for the queries behind the Evals page
  - `src/app/(dashboard)/evals/[id]/page.tsx` and `src/app/(dashboard)/evals/compare/page.tsx`
  - migration `0006` (`worker_job`)
  - tests next to each file
- **Changed:**
  - `src/worker/index.ts`
  - `src/worker/jobs/telegram-send.ts`
  - the `knowledge-search` and `check-draft` routes
  - `src/app/(dashboard)/runs/actions.ts`
  - `src/app/(dashboard)/settings/*`
  - `src/app/(dashboard)/evals/page.tsx`
  - `src/app/(dashboard)/page.tsx`
  - `src/lib/db/schema.ts`
  - `package.json`, for the `eval:inbox` script
  - `README.md`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md` (the proxy, its headers and the W1 checklist) and `docs/DECISIONS.md`, with a new entry: AI proxy through the Custom Endpoint node

## Risks

- **The proxy is in the path of every n8n model call.** A bug there stops the inbox. Mitigations:
  - the pass-through stays thin
  - tests run against recorded OpenRouter responses
  - you can point the n8n credential at OpenRouter directly in an emergency, though cost tracking stops while you do
- **Streaming through Next.js route handlers.** The response must stream, not buffer. I'll check this against the dev server and the production build, not only in tests.
- **The Custom Endpoint node isn't proven against our proxy until you wire it up.** The docs don't say outright that tool calling works through it. If it doesn't, we fall back to option B from §13: n8n calls OpenRouter directly and reports tokens itself. The proxy stays for the evals.
- **Evals depend on W1** (Q1). Until it exists, the Evals page shows mocked runs only in tests, and no real scores.
