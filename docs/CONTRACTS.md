# Contracts between n8n and Next.js

Every payload is a zod schema in `src/lib/contracts/*.ts` and is documented here (BUILD_PLAN.md §6). Example requests: `scripts/http/internal.http`.

## Authentication

- **n8n → Next.js:** header `x-internal-secret: $INTERNAL_API_SECRET` on every `/api/internal/*` route; missing or wrong secret → `401`.
- **Next.js and worker → n8n:** header `x-n8n-secret: $N8N_WEBHOOK_SECRET`, checked by the n8n Webhook nodes (Header Auth).
- **Pause switch:** when `app_settings.assistant_paused` is true, endpoints that lead to sending return `423` with `{ "paused": true }`.

## Common behaviour

- **Request id:** send `x-request-id` (up to 128 characters) to correlate logs; otherwise one is generated. It is echoed in the `x-request-id` response header and in error bodies.
- **Errors** (`errors.ts`): `{ "error": { "code", "message", "details"? }, "requestId" }`.

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_json` | Body isn't JSON |
| 400 | `invalid_request` | Fails the zod schema; `details` holds `formErrors` and `fieldErrors` |
| 401 | `unauthorized` | Missing or wrong secret |
| 404 | `unknown_business`, `unknown_run`, `unknown_prompt` | Referenced row doesn't exist |
| 503 | `embeddings_unavailable` | Ollama isn't reachable (n8n should retry) |
| 423 | — | Paused: body `{ "paused": true, ... }` |
| 500 | `internal` | Unexpected error (details only in the server log) |

## Endpoints

### `POST /api/internal/emails` (`emails.ts`)
Registers an incoming email. Idempotent on `gmailMessageId`.
- **Body:** `businessSlug`, `gmailMessageId`, `gmailThreadId`, `fromEmail`, `receivedAt` (ISO 8601 with offset); optional `fromName`, `toEmails[]`, `ccEmails[]`, `subject`, `bodyText` (default empty) and `source` (`gmail` | `test`, default `gmail`).
- **200:** `{ "status": "new" | "duplicate", "emailId" }`.
- **423** when paused: `{ "paused": true, "emailId" }`. The email is still saved; n8n stops the run.

### `POST /api/internal/runs` (`runs.ts`)
Reports a run. `action` selects the shape:
- `start`: `kind`, `source?` (default `n8n`), `externalId?` (n8n execution id), `emailId?`, `model?`, `payload?` → **201** `{ "runId" }`.
- `finish` / `fail`: `runId`, `status?` (finish: `succeeded` | `skipped`, default `succeeded`), `error` (fail, required), `model?`, `tokensIn?`, `tokensOut?`, `costUsd?`, `latencyMs?`, `payload?` → **200** `{ "runId" }`. Cost defaults to the price table in `src/config/models.ts` when `costUsd` is absent; latency defaults to now minus the start.

### `GET /api/internal/settings` (`settings.ts`)
**200:** `{ "paused", "dailySendLimit", "dailySpendCapUsd", "models": { job: modelId }, "fallbackModels": { job: modelId } }`. A fallback is used once when the job's model errors.

### `POST /api/internal/notify` (`notify.ts`)
Body `{ "text" }` (max 4096). Queues a `telegram.send` job → **202** `{ "ok": true }`. Not paused.

### `POST /api/internal/alerts` (`notify.ts`)
Body `{ "error", "level"? (default error), "workflow"?, "node"?, "executionId"?, "runId"? }`. Stores an alert and queues `alerts.notify` → **202** `{ "ok": true }`. Not paused.

### `GET /api/internal/prompts/:name` (`prompts.ts`)
**200:** `{ "name", "version", "body" }`, the latest version. Prompts are seeded from `src/lib/ai/prompts/*.md` (Phase 2).

### `POST /api/internal/tools/knowledge-search` (`knowledge.ts`)
The inbox agent's document search: vector and full-text results merged by reciprocal rank fusion, filtered by business.
- **Body:** `{ "businessSlug", "query" (1–1000 chars), "limit"? (1–20, default 5) }`.
- **200:** `{ "results": [{ "chunkId", "content", "heading", "score", "documentTitle", "effectiveDate" (YYYY-MM-DD or null), "superseded" }] }`, best first. When results conflict, prefer the one that isn't `superseded` and has the newer `effectiveDate`.
- **503** `embeddings_unavailable` when Ollama is down. Never paused: searching sends nothing.

The remaining inbox endpoints arrive in Phase 3.

## n8n webhooks Next.js calls

| Webhook | Payload | Status |
| --- | --- | --- |
| `retry-run` | `{ runId, kind, payload }` | Called by the Runs page Retry button. Mocked while `N8N_BASE_URL` is unset ([D16](DECISIONS.md)). |
