# Phase 1: Data model and internal API base

Branch: `phase-1-data-model` · Status: **approved 2026-12-11** ("approved, go with your recommendations": Q1 A, Q2 A, Q3 A)

## Goal

All of the §5 tables (except Phase 6 and Phase 8), a secured `/api/internal/*` base that n8n can call, the first endpoints, and working Settings and Runs pages (BUILD_PLAN §9, Phase 1).

**Done when**
- An integration test shows that posting the same email twice returns `duplicate` the second time and creates only one row.
- Tests show that calls without the secret get `401`, and that a paused assistant gets `423` where required.

## What I'll build

1. **Schema** (`src/lib/db/schema.ts`) and one migration.
   - Tables: `documents`, `document_chunks`, `inbound_emails`, `drafts`, `approvals`, `sent_messages`, `tasks`, `calendar_events`, `runs`, `alerts`, `prompts`, `eval_runs`, `eval_results`.
   - Every table gets `id`, `created_at`, `updated_at` and RLS (D8). Business-owned tables get `business_id`.
   - Foreign keys cascade from a child to its parent (chunk → document, draft → email, approval and sent message → draft, eval result → eval run). Optional links to an email or run (`tasks`, `calendar_events`, `runs.email_id`, `alerts.run_id`) are set to null. `business_id` is restricted.
   - `document_chunks.embedding` is `vector(768)` with an HNSW cosine index. `tsv` is a generated `tsvector` column with a GIN index. The migration enables pgvector (`create extension if not exists vector with schema extensions`).
   - `inbound_emails.gmail_message_id` is unique.
   - Fixed value sets (category, status, kind and so on) use Postgres enums, so the database rejects bad values. I'll add a DECISIONS entry for this.
2. **Internal API base** (`src/lib/internal-api.ts`): one `internalRoute()` wrapper used by every `/api/internal/*` handler. It:
   - checks `x-internal-secret` with a constant-time compare, returning `401` if it's missing or wrong;
   - takes the request id from `x-request-id` if one is sent, otherwise creates one, and echoes it in the response;
   - validates the body or query with zod, returning `400` with the field errors;
   - uses one error format: `{ "error": { "code", "message", "details"? }, "requestId" }`;
   - returns `423 { "paused": true }` for routes marked `pausable` when `assistant_paused` is true.

   `src/proxy.ts` will stop sending `/api/internal/*` to `/login`; those routes use the secret instead.
3. **Contracts** (`src/lib/contracts/*.ts`): zod schemas for every request and response below, documented in `docs/CONTRACTS.md`.
4. **Endpoints**
   - `POST /api/internal/emails`: registers an email and is safe to repeat. A second post with the same `gmail_message_id` returns `{ status: "duplicate", emailId }`. Pausable.
   - `POST /api/internal/runs`: one endpoint for `start`, `finish` and `fail`. `start` creates the run and returns `runId`; the others update it by `runId`. On finish, it computes cost from the reported cost or the price table.
   - `GET /api/internal/settings`: returns the pause state, limits and model id per job.
   - `POST /api/internal/notify` and `POST /api/internal/alerts`: queue a **pg-boss** job (`telegram.send` / `alerts.notify`), as the plan says. Alerts are also written to the `alerts` table so the dashboard can show them. No worker consumes the jobs until Phase 4.
   - `GET /api/internal/prompts/:name`: the latest version of a prompt, or `404`. `pnpm db:seed` loads `src/lib/ai/prompts/*.md` and adds a new version only when the text has changed. The prompt files themselves arrive in Phase 2; Phase 1 tests use fixture rows.
5. **Helpers**: `src/lib/runs.ts` (start, finish and fail a run), `src/lib/settings.ts` (read and update `app_settings`), and `computeCost()` with a price table in `src/config/models.ts`. The reported cost wins; the table is the fallback, and an unknown model costs `null`, not `0`. Each has unit tests.
6. **Settings page**: the pause switch, daily send limit, daily spending cap and model per job. Saved through server actions with zod validation; errors show next to their field.
7. **Runs page**:
   - A list of the newest 50 runs, filtered by kind and status through the URL.
   - A detail page at `/runs/[id]` showing tokens, cost, latency, error and payload.
   - A **Retry** button that calls the n8n `retry-run` webhook through `src/lib/n8n/client.ts` (header `x-n8n-secret`). See Q2 for what it does before n8n exists.
8. **`scripts/http/*.http`**: requests that imitate n8n. They work with the VS Code REST Client and JetBrains, and I'll add one curl example per endpoint.
9. **Environment**: `INTERNAL_API_SECRET` (at least 32 characters), `N8N_WEBHOOK_SECRET` and `N8N_BASE_URL` go into `.env.example` and `src/env.ts` (rule 9).

**Not in Phase 1:** classification, drafts, approvals, sent messages, follow-ups, tasks and events endpoints (Phase 3), knowledge search (Phase 2), and the worker consuming jobs (Phase 4).

## Files I'll touch

```
src/lib/db/schema.ts, drizzle/0001_*.sql (+ meta)
src/lib/internal-api.ts, src/lib/contracts/{emails,runs,settings,notify,alerts,prompts,errors}.ts
src/app/api/internal/{emails,runs,settings,notify,alerts}/route.ts, src/app/api/internal/prompts/[name]/route.ts
src/lib/{runs,settings,queue}.ts, src/lib/n8n/client.ts, src/config/models.ts
src/proxy.ts (matcher), src/env.ts, .env.example
src/app/(dashboard)/settings/{page.tsx,actions.ts,settings-form.tsx}
src/app/(dashboard)/runs/{page.tsx,[id]/page.tsx,actions.ts}
scripts/seed.mts (prompts loader), scripts/http/*.http
tests: src/lib/**/*.test.ts (unit), src/app/api/internal/**/*.test.ts (integration), vitest setup for a test database
.github/workflows/ci.yml (Postgres service, see Q1)
docs/CONTRACTS.md, docs/ARCHITECTURE.md, docs/DECISIONS.md, README.md
package.json (pg-boss, pinned)
```

## Open questions

### Q1. Where the integration tests get a database
The duplicate-email test needs real Postgres (a unique constraint is the point of it).
- **A.** Tests use a separate database, `frontwise_test`, on the local Supabase Postgres. A Vitest global setup creates it, migrates it and empties it between tests. CI runs a `pgvector/pgvector:pg17` service container with the same connection string. No secrets needed.
- B. Integration tests run only locally and CI runs unit tests only. That's simpler, but CI wouldn't prove the acceptance criteria.

**Recommendation: A.** Your dev data is never touched, and CI proves the Phase 1 "done when".

### Q2. What the Retry button does before n8n exists
- **A.** If `N8N_BASE_URL` is unset, the n8n client uses a built-in mock: it logs the request, records a `skipped` run with a "mock: n8n not configured" note, and the button shows that message. Once you set `N8N_BASE_URL` (Phase 3), it calls the real webhook.
- B. Disable the button until n8n is configured. Less code, but nothing to see or test until Phase 3.

**Recommendation: A.** The button visibly works in Phase 1, and the n8n client's request format is tested with msw from day one.

### Q3. Refund requests: their own category?
§1 lists the categories `booking, question, complaint, invoice, spam, newsletter, other`, but §8 rule 7 and the Phase 5 evals treat **refund requests** separately.
- **A.** Add `refund` as its own category. Rule 7 then holds `complaint`, `refund` and `invoice`.
- B. Keep the §1 list. A refund counts as a `complaint` with `extracted.refundRequested = true`.

**Recommendation: A.** It's one enum value, it makes rule 7 a simple category check, and the evals can score it directly.

## Decided without asking (tell me if you disagree)
- **Values I'm choosing**, since the plan doesn't give them:
  - urgency: `low | normal | high`
  - draft status: `pending_check | held | awaiting_approval | approved | rejected | sent | superseded`
  - task status: `open | done`
- **Only `/emails` is pausable in Phase 1.** Notices and alerts to the owner must still get through while the assistant is paused.
- **Times** are stored in UTC and shown in the business timezone (Asia/Manila).

## Risks
- **pgvector on plain Postgres in CI:** the `extensions` schema is Supabase-specific, so the migration creates it if it's missing. The CI image ships with pgvector.
- **pg-boss inside Next.js route handlers:** it needs one long-lived instance per server process, not one per request. I'll check the current pg-boss docs for the send-only setup and pin the version.
- **Cache Components:** the Runs and Settings pages read the database and the URL, so they stream behind `<Suspense>`, and server actions refresh them.
- **The Podman machine is stopped right now.** I'll start it with `podman machine start` when I need the database. D: has 55 GB free.
