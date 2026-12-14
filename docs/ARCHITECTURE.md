# Architecture

Frontwise has two sides that share one core (see BUILD_PLAN.md §1):

- **n8n** orchestrates: Gmail, Calendar and Tasks, the inbox AI agent, schedules and the error workflow.
- **Next.js** is the product: dashboard, database, knowledge base, safety checks, front desk chat, Stripe signup, and the worker (pg-boss jobs and the Telegram bot).

n8n calls Next.js tool endpoints under `/api/internal/*`; Next.js and the worker call n8n webhooks. Contracts live in [CONTRACTS.md](CONTRACTS.md).

## What exists after Phase 4

```
Browser ──► src/proxy.ts (refresh Supabase session, redirect signed-out users to /login)
              │
              ├─► (auth)/login        server action → Supabase Auth (email + password)
              └─► (dashboard)/*       Inbox (list, email detail), Approvals, Tasks, Knowledge, Runs and Settings work

n8n ──► /api/internal/*                secret header, zod, request id, consistent errors (src/lib/internal-api.ts)
          emails · emails/:id · tools/knowledge-search · tools/check-draft · drafts · approvals · approvals/pending
          sent · follow-ups/due · follow-ups/:id · tasks · events · runs · settings · notify · alerts · prompts/:name
          notify, alerts and approvals queue pg-boss jobs for the worker

n8n model node ──► /api/llm/v1/chat/completions   AI proxy (src/lib/ai/proxy.ts) ──► OpenRouter
                    model from Settings per job · pause 423 · spending cap 402 · a run per call (tokens, cost)

worker (src/worker)                   pg-boss consumers + the owner's Telegram bot (grammY, long polling)
  telegram.send     approval message · notify text · decision update      ──► Telegram Bot API
  approval.decided  approve ─► n8n send-approved-draft (W2), then decision update
  alerts.notify     stored alert ─► Telegram, sets delivered_at
  bot               buttons ─► approveDraft / rejectDraft / requestRevision ─► revise-draft (W3)
                    free text ─► assistant-command (W4) · /status /pause /resume

Postgres (local Supabase)
  every BUILD_PLAN §5 table except Phase 6 and 8, plus telegram_updates; Drizzle schema in src/lib/db/schema.ts, RLS on
  pgboss.*                            job queue tables (pg-boss)
```

- **Runtime:** local Supabase (Postgres, Auth, Studio) via the Supabase CLI. `app` and `worker` run in Compose with Docker or Podman and reach Supabase through `host.docker.internal`.
- **Config:** every environment variable is validated by `src/env.ts` at startup (`src/instrumentation.ts` imports it).
- **Data access:** the app connects to Postgres directly as `postgres` through Drizzle. Supabase's Data API is not used, and RLS with no policies keeps it closed.
- **Rendering:** Next.js 16 with Cache Components. Pages prerender a static shell; anything that reads the session cookie streams in behind `<Suspense>`.
- **Internal API:** route handlers wrap `internalRoute()`, which checks the secret, validates with zod and formats errors. `/api/internal/*` is excluded from the session proxy.
- **n8n client:** `src/lib/n8n/client.ts` posts to `${N8N_BASE_URL}/webhook/<name>`; without `N8N_BASE_URL` it is a logged no-op.
- **AI calls:** everything Next.js sends to a model goes through `aiCall()` in `src/lib/ai/call.ts` (OpenRouter via the Vercel AI SDK). It checks the pause switch and the daily spending cap, logs a `runs` row with tokens, cost and latency, applies a 30 s timeout, and retries once on the job's fallback model.
- **AI proxy (n8n's model calls):** `POST /api/llm/v1/chat/completions` is OpenAI-compatible. n8n's Custom Endpoint Chat Model sends `x-internal-secret` and `x-frontwise-job`; the proxy picks the model from Settings (or `x-frontwise-model` for evals), forwards the body unchanged otherwise, streams the answer through, and records one `runs` row per call from the usage OpenRouter reports. Pause and spending cap apply as in `aiCall()`; it falls back once to the job's fallback model only if OpenRouter fails before answering ([D31](DECISIONS.md)). `/api/llm/*` is excluded from the session proxy.
- **Knowledge base:** `src/lib/rag/`. Upload, extract (`unpdf` for PDFs; CSV rows become headed sections), chunk by heading (~600 tokens, one-paragraph overlap), embed with Ollama `nomic-embed-text` (768 dims), store in `document_chunks`. Search fuses vector and full-text ranks ([D22](DECISIONS.md)); outdated documents rank lower ([D21](DECISIONS.md)).

```
upload ─► storage/documents/… ─► extract ─► chunk ─► Ollama /api/embed ─► document_chunks (vector + tsvector)
query  ─► Ollama (search_query:) ─┬─► HNSW cosine top 20 ─┐
                                  └─► full-text top 20 ───┴─► RRF ─► superseded × 0.5 ─► results
```
- **Safety checks:** `src/lib/safety/`. Seven pure rules (recipient, attachments, grounded facts, links, shape, banned phrases, category), then a model review from a different provider (`google/gemini-3.1-flash-lite` by default), which fails closed ([D23](DECISIONS.md), [D24](DECISIONS.md)).

```
W1: emails ─► emails/:id ─► tools/check-draft ─┬─ pass ─► (Gmail draft) ─► drafts ─► approvals ─► owner approves
                                               └─ fail ─► draft held, owner notified          │
W2: send-approved-draft ◄──────────────────────────────────────────────────────────────────────┘
    ─► settings (paused? limit?) ─► (Gmail send) ─► sent ─► follow-up due in N days ─► W6
```

- **Worker:** `src/worker/index.ts` runs one pg-boss instance (supervision and scheduling on; Next.js only sends) and consumes `telegram.send`, `approval.decided` and `alerts.notify`, each with up to 5 retries and exponential backoff. Every job is parsed with its zod schema (`src/lib/contracts/jobs.ts`); a malformed one is logged and dropped. Every handler is safe to run twice ([D30](DECISIONS.md)). A job's final failure becomes a failed `worker_job` run plus an alert (except for `alerts.notify` itself), with the bot token blanked out of every stored error; Retry on the Runs page queues the job again. `approval.decided` rechecks the pause switch and the send limit right before asking W2 to send ([D33](DECISIONS.md)).
- **Failure switch:** `app_settings.fault_injection`, set in Settings and ignored in production. `knowledge_search` and `check_draft` answer 503 `injected_fault`; `telegram_send` makes the `telegram.send` job throw while alerts still get through (`src/lib/faults.ts`).
- **Evals:** `pnpm eval:inbox` (`evals/run.ts`, `src/lib/evals/`) sends each case through W1 in test mode with the model in `x-frontwise-model`, scores the answer by plain matching and stores `eval_runs`/`eval_results` plus `evals/results/`. Eval emails (`eval-…` message ids) stay off the Approvals page and out of the owner's counts ([D32](DECISIONS.md)).
- **Overview:** today's emails, approvals, sends, holds, failed runs and spend, from `assistantStatus()`, the same numbers as the bot's `/status`.
- **Telegram bot:** `src/worker/telegram/`. grammY with long polling, so no public URL is needed. Only `TELEGRAM_OWNER_CHAT_ID` is answered, and each `update_id` is stored in `telegram_updates` so a redelivered update is skipped. Without the Telegram variables the worker runs without the bot, and Telegram jobs wait in the queue ([D29](DECISIONS.md)).

```
W1 ─► approvals ─► telegram.send ─► 📨 draft  [Approve] [Edit] [Reject]
                                       │ Approve ─► approveDraft ─► approval.decided ─► W2 send-approved-draft (retried)
                                       │ Reject  ─► rejectDraft  ─► approval.decided ─► (message updated)
                                       └ Edit    ─► "What should I change?" (force reply) ─► reply ─► revise-draft (W3)
                                                    ─► new version ─► approvals ─► a new approval message
dashboard Approve/Reject ─► the same functions; the Telegram message is updated by a decision_update job
```
