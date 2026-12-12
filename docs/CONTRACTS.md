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
| 404 | `unknown_business`, `unknown_run`, `unknown_prompt`, `unknown_email`, `unknown_draft`, `unknown_follow_up` | Referenced row doesn't exist (a malformed `:id` counts as unknown) |
| 409 | `draft_not_approvable`, `draft_not_approved` | The draft is in the wrong state for this step |
| 503 | `embeddings_unavailable` | Ollama isn't reachable (n8n should retry) |
| 423 | — | Paused: body `{ "paused": true, ... }` |
| 500 | `internal` | Unexpected error (details only in the server log) |

## Endpoints

### `POST /api/internal/emails` (`emails.ts`)
Registers an incoming email. Idempotent on `gmailMessageId`.
- **Body:** `businessSlug`, `gmailMessageId`, `gmailThreadId`, `fromEmail`, `receivedAt` (ISO 8601 with offset); optional `fromName`, `replyTo` (the Reply-To address, which safety rule 1 then requires), `toEmails[]`, `ccEmails[]`, `subject`, `bodyText` (default empty) and `source` (`gmail` | `test`, default `gmail`).
- **200:** `{ "status": "new" | "duplicate", "emailId" }`.
- **423** when paused: `{ "paused": true, "emailId" }`. The email is still saved; n8n stops the run.

### `POST /api/internal/runs` (`runs.ts`)
Reports a run. `action` selects the shape:
- `start`: `kind`, `source?` (default `n8n`), `externalId?` (n8n execution id), `emailId?`, `model?`, `payload?` → **201** `{ "runId" }`.
- `finish` / `fail`: `runId`, `status?` (finish: `succeeded` | `skipped`, default `succeeded`), `error` (fail, required), `model?`, `tokensIn?`, `tokensOut?`, `costUsd?`, `latencyMs?`, `payload?` → **200** `{ "runId" }`. Cost defaults to the price table in `src/config/models.ts` when `costUsd` is absent; latency defaults to now minus the start.

### `GET /api/internal/settings` (`settings.ts`)
**200:** `{ "paused", "dailySendLimit", "dailySpendCapUsd", "models": { job: modelId }, "fallbackModels": { job: modelId }, "sentToday", "sendLimitReached" }`. W2 checks `paused` and `sendLimitReached` again right before sending. A fallback is used once when the job's model errors.

### `POST /api/internal/notify` (`notify.ts`)
Body `{ "text" }` (max 4096). Queues a `telegram.send` job (`kind: "notify"`) → **202** `{ "ok": true }`. Not paused. The worker sends the text as plain text (no HTML or Markdown), so format it with line breaks and emoji only.

### `POST /api/internal/alerts` (`notify.ts`)
Body `{ "error", "level"? (default error), "workflow"?, "node"?, "executionId"?, "runId"? }`. Stores an alert and queues `alerts.notify` → **202** `{ "ok": true }`. Not paused.

### `GET /api/internal/prompts/:name` (`prompts.ts`)
**200:** `{ "name", "version", "body" }`, the latest version. Prompts are seeded from `src/lib/ai/prompts/*.md` (Phase 2).

### `POST /api/internal/tools/knowledge-search` (`knowledge.ts`)
The inbox agent's document search: vector and full-text results merged by reciprocal rank fusion, filtered by business.
- **Body:** `{ "businessSlug", "query" (1–1000 chars), "limit"? (1–20, default 5) }`.
- **200:** `{ "results": [{ "chunkId", "content", "heading", "score", "documentTitle", "effectiveDate" (YYYY-MM-DD or null), "superseded" }] }`, best first. When results conflict, prefer the one that isn't `superseded` and has the newer `effectiveDate`.
- **503** `embeddings_unavailable` when Ollama is down. Never paused: searching sends nothing.

### `PATCH /api/internal/emails/:id` (`inbox.ts`)
W1 saves the agent's classification.
- **Body:** `{ "category": booking|question|complaint|refund|invoice|spam|newsletter|other, "urgency": low|normal|high, "needsReply", "summary", "extracted"?, "confidence"? }`.
- **200:** `{ "ok": true, "status" }`: `spam`, `no_reply_needed` (no reply needed, or a newsletter) or `drafting`. Continue to a draft only on `drafting`.

### `POST /api/internal/tools/check-draft` (`inbox.ts`)
Runs the seven safety rules (BUILD_PLAN §8) and, only if they all pass, the model review. Records the result as a new draft version.
- **Body:** `{ "emailId", "body", "citations": [{ "chunkId", "quote" }], "model" (the drafting model), "promptVersion"?, "revisionInstructions"? (W3), "to": [..], "cc"?, "bcc"?, "attachments"? (file names) }`.
- **200:** `{ "draftId", "version", "verdict": pass|fail, "checks": [{ "rule", "passed", "reasons" }], "review": { "verdict": pass|fail|skipped, "issues": [{ "type", "quote", "reason" }], "model"?, "error"? } }`.
  - `pass`: the draft is `awaiting_approval`. Save it in Gmail, call `/drafts`, then `/approvals`.
  - `fail`: the draft and email are `held`. Notify the owner with the reasons (`/notify`).
- **423** when paused (nothing is checked or recorded).
- The review fails closed: if it can't run (error, timeout, spending cap, or no reviewer from a different provider than `model`), `review.error` says why and the verdict is `fail`.

### `POST /api/internal/drafts` (`inbox.ts`)
Attaches the Gmail draft id after n8n saved the checked draft in Gmail.
- **Body:** `{ "draftId", "gmailDraftId" }` → **200** `{ "draftId", "status" }`. **423** `{ "paused": true, "draftId" }` when paused; the id is saved first, so stop the run without losing it.

### `POST /api/internal/approvals` (`inbox.ts`)
Asks the owner to approve: records a pending approval, sets the email to `awaiting_approval`, and queues the Telegram message with Approve, Edit and Reject buttons (delivered by the worker).
- **Body:** `{ "draftId" }` → **201** `{ "approvalId" }` (**200** with the same id if already requested).
- **409** `draft_not_approvable` unless the draft passed its check. **423** when paused.

### `GET /api/internal/approvals/pending` (`inbox.ts`)
For W5: `{ "items": [{ "approvalId", "draftId", "emailId", "fromEmail", "fromName", "subject", "summary", "requestedAt" }] }`, oldest first.

### `POST /api/internal/sent` (`inbox.ts`)
W2 sent the approved draft. Records it and schedules the follow-up (`followUpDays` from the business settings). Idempotent per draft; never paused.
- **Body:** `{ "draftId", "gmailMessageId", "sentAt"? }` → **200** `{ "ok": true }`. **409** `draft_not_approved` for a draft that wasn't approved.

### `GET /api/internal/follow-ups/due` and `PATCH /api/internal/follow-ups/:id` (`inbox.ts`)
- GET: `{ "items": [{ "followUpId", "emailId", "gmailThreadId", "toEmail", "subject", "sentAt", "dueAt" }] }`, pending follow-ups past their due time.
- PATCH body `{ "status": replied|task_created|cancelled }` → `{ "ok": true }`.

### `POST /api/internal/tasks` and `POST /api/internal/events` (`inbox.ts`)
Mirror what n8n created in Google. Upsert on the Google id, so retries and later updates are safe.
- Tasks: `{ "businessSlug", "googleTaskId", "title", "notes"?, "dueAt"?, "status"? (open|done), "sourceEmailId"? }` → `{ "id" }`.
- Events: `{ "businessSlug", "googleEventId", "title", "startsAt", "endsAt", "sourceEmailId"? }` → `{ "id" }`.

## n8n webhooks Next.js calls

| Webhook | Payload | Status |
| --- | --- | --- |
| `retry-run` | `{ runId, kind, payload }` | Called by the Runs page Retry button. |
| `send-approved-draft` | `{ draftId, gmailDraftId, threadId }` | Called by the worker's `approval.decided` job after Approve (dashboard or Telegram), which checked the pause switch and send limit. **Retried** with backoff on any non-2xx or timeout, so W2 may receive the same draft twice: it must send the existing Gmail draft (never re-create it) and check `GET /settings` first. Gmail deletes a sent draft, so a second send of the same `gmailDraftId` fails instead of sending again. Answer quickly (respond before the Gmail send if needed): the call times out after 15 s. |
| `revise-draft` | `{ draftId, emailId, instructions }` | Telegram Edit: the owner's reply to "What should I change?". Called once, not retried. W3 records the new version through `/tools/check-draft` (with `revisionInstructions`) and `/approvals`, which sends a new approval message. |
| `assistant-command` | `{ text, chatId }` → `{ reply }` | Telegram free text. Called once; the bot shows `reply` as plain text (max 4096 characters). Respond within 15 s. |
| `inbox-process` | email fields and `mode: "test"` | Eval runner (Phase 5). |

Every webhook is mocked (logged, nothing sent) while `N8N_BASE_URL` is unset ([D16](DECISIONS.md)).

## Worker queues (`src/lib/contracts/jobs.ts`)

Internal to Next.js and the worker (n8n never sees them). pg-boss, up to 5 retries with exponential backoff from 5 s.

| Queue | Payload | Sent by |
| --- | --- | --- |
| `telegram.send` | `{ kind: "approval", approvalId }` · `{ kind: "notify", text }` · `{ kind: "decision_update", approvalId }` | `/approvals`, `/notify`, `approval.decided` |
| `approval.decided` | `{ approvalId, draftId, decision: approve\|reject }` | `approveDraft()` and `rejectDraft()` (dashboard and Telegram) |
| `alerts.notify` | `{ alertId }` | `/alerts` |

Each payload may also carry the `requestId` of the request that queued it.

## Building W1–W7 in n8n

Start n8n with `pnpm n8n:up` and open http://localhost:5678. From n8n, Next.js is at `http://host.docker.internal:3000`.
- **Credentials:** one Header Auth credential named `frontwise-internal` (`x-internal-secret` = `INTERNAL_API_SECRET`) for every HTTP Request node, and one named `frontwise-webhook` (`x-n8n-secret` = `N8N_WEBHOOK_SECRET`) for every Webhook node.
- **Every workflow** reports itself to `/runs` (`start`, then `finish` or `fail` with tokens and cost), and turns on retry-on-fail for Gmail and HTTP Request nodes.
- **Stop on 423:** any 423 response means the assistant is paused. End the run without an error.

| Workflow | Calls, in order |
| --- | --- |
| W1 Inbox | `POST /emails` (stop on `duplicate` or 423) → `GET /prompts/inbox-agent` → AI Agent (tool: `/tools/knowledge-search`) → `PATCH /emails/:id` → if `drafting`: `/tools/check-draft` → **pass:** Gmail create draft → `/drafts` → `/approvals`; **fail:** `/notify` with the reasons |
| W2 Send | `send-approved-draft` webhook → `GET /settings` (stop if `paused` or `sendLimitReached`) → Gmail send draft → `/sent` |
| W3 Revise | `revise-draft` webhook → `GET /prompts/revise-draft` → AI Agent → `/tools/check-draft` (with `revisionInstructions`) → as W1 from the check |
| W4 Assistant | `assistant-command` webhook → AI Agent with Calendar and Tasks tools → `/tasks`, `/events` → respond `{ reply }` |
| W5 Briefing | Schedule 07:00 Asia/Manila → Calendar, Tasks, `GET /approvals/pending` → summary → `/notify` |
| W6 Follow-ups | Hourly → `GET /follow-ups/due` → per item, check the Gmail thread → `PATCH /follow-ups/:id` `replied`, or create a Google Task → `/tasks` → `PATCH` `task_created` → `/notify` |
| W7 Errors | Error Trigger → `/alerts` with workflow, node, error and execution id |
