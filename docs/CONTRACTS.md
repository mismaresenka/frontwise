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
| 503 | `injected_fault` | The failure switch is on for this step (development only; `knowledge-search` and `check-draft`) |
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
- `start`: `kind` (`runKind` in `src/lib/db/schema.ts`; W1 sends `inbox_agent`, W2 `send_reply`), `source?` (default `n8n`), `externalId?` (n8n execution id), `emailId?`, `model?`, `payload?` → **201** `{ "runId" }`.
- `finish` / `fail`: `runId`, `status?` (finish: `succeeded` | `skipped`, default `succeeded`), `error` (fail, required), `model?`, `tokensIn?`, `tokensOut?`, `costUsd?`, `latencyMs?`, `payload?` → **200** `{ "runId" }`. Cost defaults to the price table in `src/config/models.ts` when `costUsd` is absent; latency defaults to now minus the start.

### `GET /api/internal/settings` (`settings.ts`)
**200:** `{ "paused", "dailySendLimit", "dailySpendCapUsd", "models": { job: modelId }, "fallbackModels": { job: modelId }, "sentToday", "sendLimitReached" }`. W2 checks `paused` and `sendLimitReached` again right before sending. A fallback is used once when the job's model errors.

### `POST /api/internal/notify` (`notify.ts`)
Body `{ "text" }` (max 4096). Queues a `telegram.send` job (`kind: "notify"`) → **202** `{ "ok": true }`. Not paused. The worker sends the text as plain text (no HTML or Markdown), so format it with line breaks and emoji only.

### `POST /api/internal/alerts` (`notify.ts`)
Body `{ "error", "level"? (default error), "workflow"?, "node"?, "executionId"?, "runId"? }`. Stores an alert and queues `alerts.notify` → **202** `{ "ok": true }`. Not paused. With `executionId`, every run that execution left `started` (same `external_id`) is marked `failed` with the alert text, and the alert is linked to it, so a crashed W1 run doesn't stay "started". When `error` is n8n's report of a failed call to this app (`503 - "{…}"`), the alert shows that call's own message and status; any other text is shown as is. The original text is logged.

### `GET /api/internal/prompts/:name` (`prompts.ts`)
**200:** `{ "name", "version", "body" }`, the latest version. Prompts are seeded from `src/lib/ai/prompts/*.md` (Phase 2). With `?businessSlug=…`, `{{businessName}}` and `{{emailSignature}}` in `body` are filled in from that business (**404** `unknown_business` if there's no such business).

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
- **Body:** `{ "emailId", "body", "citations": [{ "chunkId", "quote" }], "model"? (the drafting model; leave it out when drafting through the AI proxy, which then supplies it from its latest run for this email; **400** `unknown_draft_model` if there is none), "promptVersion"?, "revisionInstructions"? (W3), "to": [..], "cc"?, "bcc"?, "attachments"? (file names) }`.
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

## AI proxy: `POST /api/llm/v1/chat/completions` (`src/lib/ai/proxy.ts`)

OpenAI-compatible chat completions for n8n's **Custom Endpoint Chat Model** node ([D31](DECISIONS.md)). Credential: Base URL `http://host.docker.internal:3000/api/llm/v1`, Authentication **API Key in Header**, header `x-internal-secret`.

| Header | Required | Meaning |
| --- | --- | --- |
| `x-internal-secret` | yes | `INTERNAL_API_SECRET`; otherwise **401** |
| `x-frontwise-job` | yes | `inbox_agent`, `revise`, `briefing`, `front_desk_chat` or `safety_review`: picks the model from Settings and the run's `kind` |
| `x-frontwise-model` | no | Use this model instead of the setting, with no fallback (evals) |
| `x-frontwise-email-id` | no | Links the run to an email (ignored if no such email) |
| `x-frontwise-eval` | no | `<evalRunId>:<caseId>`, stored in the run's payload |
| `x-n8n-execution-id` | no | Sent by n8n by default; stored as `runs.external_id` |

- **Body:** any chat completions request with `messages`. Only `model` is replaced; tools, `stream` and everything else pass through.
- **Response:** OpenRouter's response, unchanged. With `stream: true`, the SSE stream is passed through as it arrives.
- **Errors** (OpenAI shape `{ error: { message, type, code } }`): **400** bad headers or body · **402** `spend_cap` · **423** `paused` (`inbox_agent` and `revise` only; also `{ paused: true }`) · **502** OpenRouter unreachable · OpenRouter's own 4xx and 5xx pass through.
- **Fallback:** if OpenRouter fails before answering (network, 5xx or 429), the call is retried once on the job's fallback model. Not with `x-frontwise-model`, and never after streaming has started.
- **Runs:** one row per attempt, with source `n8n`, the tokens and cost OpenRouter reports, latency, and `payload.proxy = true`.

## Front desk chat (public, Phase 6: `src/lib/contracts/chat.ts`)

No secret and no login: every field is visitor input. `src/proxy.ts` leaves `/b/*` and `/api/chat` public.

### `POST /api/chat`
- **Body:** `{ "slug", "conversationId"?, "message" }`. `message` is 1–2,000 characters. Only the new message is sent: the history always comes from the database. An unknown or foreign `conversationId` starts a new conversation.
- **200:** an AI SDK UI-message stream: `start`, a transient `data-conversation` part `{ conversationId }` (the browser keeps it in `localStorage`), the reply's text, then `data-citations` `[{ ref, documentTitle, quote }]`, then `finish`. Tool calls and their results stay on the server. The reply text keeps its `[S1]` markers; the browser turns them into footnotes.
- **Errors:** `{ "error": { "code", "message" }, "offline"? }`.

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_request` | Fails the schema |
| 404 | `unknown_business` | No business with that slug |
| 423 | `paused` | The assistant is paused. `offline: { reason, contactEmail }`; nothing is created or called ([D35](DECISIONS.md)) |
| 503 | `spend_cap` | Today's AI spending cap is reached. `offline` as above; the visitor's message is saved |
| 429 | `turn_limit` | The conversation has 30 visitor messages |

### `GET /api/chat?slug=…&conversationId=…`
- **200:** `{ "conversationId", "messages": [{ "id", "role", "text", "citations" }] }`, only for a web conversation of that business (otherwise an empty list).

### Agent tools (`src/lib/ai/tools/front-desk.ts`)

Each tool validates its own input, because visitors write the text the model passes to it.

| Tool | Input | Output |
| --- | --- | --- |
| `search_knowledge` | `{ query }` (≤ 300 chars) | `{ results: [{ ref, document, heading, effectiveDate, superseded, content }] }`, refs `S1`… for this reply ([D37](DECISIONS.md)) |
| `get_free_slots` | `{}` | `{ slots: [{ slotId, label, placesLeft }] }`: the next 4 weeks of trial classes, starting at least an hour from now; never who booked |
| `book_appointment` | `{ slotId, name, email }` | `{ status: "booked" \| "already_booked" \| "full" \| "unknown_slot", slotId, label?, eventId? }`; a booking also records the lead ([D34](DECISIONS.md)) |
| `capture_lead` | `{ name, email, interest? }` | `{ saved: true }`; the conversation becomes `lead` (a `handoff` stays `handoff`) |
| `handoff_to_human` | `{ summary, email?, name? }` | `{ handedOff: true }`, or `{ handedOff: false, reason }` without an email. Marks the conversation `handoff` and queues a Telegram `notify` (not for eval conversations) |
| `record_unanswered_question` | `{ question }` | `{ recorded: true }`; listed on the Unanswered page |

## n8n webhooks Next.js calls

| Webhook | Payload | Status |
| --- | --- | --- |
| `retry-run` | `{ runId, kind, payload }` | Called by the Runs page Retry button. |
| `send-approved-draft` | `{ draftId, gmailDraftId, threadId }` | Called by the worker's `approval.decided` job after Approve (dashboard or Telegram), which checked the pause switch and send limit. **Retried** with backoff on any non-2xx or timeout, so W2 may receive the same draft twice: it must send the existing Gmail draft (never re-create it) and check `GET /settings` first. Gmail deletes a sent draft, so a second send of the same `gmailDraftId` fails instead of sending again. Answer 2xx only after Gmail has sent the draft ([D41](DECISIONS.md)); the call times out after 15 s. |
| `revise-draft` | `{ draftId, emailId, instructions, email: { fromEmail, fromName, replyTo, subject, bodyText, gmailThreadId }, draft: { body, citations, gmailDraftId } }` | Telegram Edit: the owner's reply to "What should I change?". `email` and `draft` are everything W3 needs to revise ([D42](DECISIONS.md)); `fromName`, `replyTo` and `gmailDraftId` can be null. The call times out after 15 s, so W3 answers before it runs the agent. Called once, not retried. W3 records the new version through `/tools/check-draft` (with `revisionInstructions`) and `/approvals`, which sends a new approval message. |
| `assistant-command` | `{ text, chatId }` → `{ reply }` | Telegram free text. Called once; the bot shows `reply` as plain text (max 4096 characters). Respond within 15 s. |
| `inbox-process` | email fields and `mode: "test"`, plus `model` and `evalCase` from the eval runner | Eval runner (Phase 5). Request and answer: `inboxProcessRequest` and `inboxProcessResponse` in `src/lib/contracts/evals.ts`. Eval emails use the message id `eval-<evalRunId>-<caseId>`; they never appear on the Approvals page or in the owner's counts. |

Every webhook is mocked (logged, nothing sent) while `N8N_BASE_URL` is unset ([D16](DECISIONS.md)).

## Worker queues (`src/lib/contracts/jobs.ts`)

Internal to Next.js and the worker (n8n never sees them). pg-boss, up to 5 retries with exponential backoff from 5 s.

| Queue | Payload | Sent by |
| --- | --- | --- |
| `telegram.send` | `{ kind: "approval", approvalId }` · `{ kind: "notify", text }` · `{ kind: "decision_update", approvalId }` | `/approvals`, `/notify`, `approval.decided` |
| `approval.decided` | `{ approvalId, draftId, decision: approve\|reject }` | `approveDraft()` and `rejectDraft()` (dashboard and Telegram) |
| `alerts.notify` | `{ alertId }` | `/alerts` |

Each payload may also carry the `requestId` of the request that queued it.

**Failures.** A job that throws is retried. After its final retry, the worker records a failed `worker_job` run with the payload `{ queue, jobId, data, attempts }`, stores an alert and queues `alerts.notify`. The exception is a failed `alerts.notify` job itself, which gets no alert, because that alert would fail the same way. Bot tokens are removed from the stored error text. The Runs page's **Retry** button queues `data` again on the same queue.

## Building W1–W7 in n8n

Start n8n with `pnpm n8n:up` and open http://localhost:5678. From n8n, Next.js is at `http://host.docker.internal:3000`.
- **Credentials:** one Header Auth credential named `frontwise-internal` (`x-internal-secret` = `INTERNAL_API_SECRET`) for every HTTP Request node, and one named `frontwise-webhook` (`x-n8n-secret` = `N8N_WEBHOOK_SECRET`) for every Webhook node.
- **Every workflow** reports itself to `/runs` (`start`, then `finish` or `fail` with tokens and cost), and turns on retry-on-fail for Gmail and HTTP Request nodes.
- **Stop on 423:** any 423 response means the assistant is paused. End the run without an error.

| Workflow | Calls, in order |
| --- | --- |
| W1 Inbox | `POST /emails` (stop on `duplicate` or 423) → `GET /prompts/inbox-agent` → AI Agent (tool: `/tools/knowledge-search`) → `PATCH /emails/:id` → if `drafting`: `/tools/check-draft` → **pass:** Gmail create draft → `/drafts` → `/approvals`; **fail:** `/notify` with the reasons |
| W2 Send | `send-approved-draft` webhook → `GET /settings` (stop if `paused` or `sendLimitReached`) → Gmail send draft → respond → `/sent` ([step by step](#w2-step-by-step)) |
| W3 Revise | `revise-draft` webhook → `GET /prompts/revise-draft` → AI Agent → `/tools/check-draft` (with `revisionInstructions`) → as W1 from the check |
| W4 Assistant | `assistant-command` webhook → AI Agent with Calendar and Tasks tools → `/tasks`, `/events` → respond `{ reply }` |
| W5 Briefing | Schedule 07:00 Asia/Manila → Calendar, Tasks, `GET /approvals/pending` → summary → `/notify` |
| W6 Follow-ups | Hourly → `GET /follow-ups/due` → per item, check the Gmail thread → `PATCH /follow-ups/:id` `replied`, or create a Google Task → `/tasks` → `PATCH` `task_created` → `/notify` |
| W7 Errors | Error Trigger → `/alerts` with workflow, node, error and execution id |

## W1 step by step (Phase 5)

Build the **test-mode path first**: it needs no Google credentials, and the evals use it. Add the Gmail path after it works. Items marked *(Phase 5)* depend on Next.js changes in this phase. The steps say what to do until those land.

### 0. Before you start
- [ ] In `.env`, set `N8N_BASE_URL`: use `http://n8n:5678` if the app runs in Compose, or `http://localhost:5678` if you run `pnpm dev` on the host. Also set `N8N_WEBHOOK_SECRET` (any long random string).
- [ ] Run `pnpm n8n:up`, open http://localhost:5678 and create the n8n owner account. The pinned image is 3.6.2; the Custom Endpoint node needs 3.4.0 or newer.
- [ ] Make sure the app is running (`pnpm dev:up`, or `pnpm dev`), then run `pnpm db:seed`.

### 1. Credentials
- [ ] **`frontwise-internal`**: Header Auth, name `x-internal-secret`, value `INTERNAL_API_SECRET`. Used by every HTTP Request node.
- [ ] **`frontwise-webhook`**: Header Auth, name `x-n8n-secret`, value `N8N_WEBHOOK_SECRET`. Used by every Webhook node.
- [ ] **`frontwise-llm`**: Custom Model Endpoint credential.
  - Base URL: `http://host.docker.internal:3000/api/llm/v1`
  - Authentication: **API Key in Header**, Header Name `x-internal-secret`, key `INTERNAL_API_SECRET`, no prefix
  - To bypass the proxy (for example while debugging), set Base URL to `https://openrouter.ai/api/v1` with Authentication **Bearer Token** = your OpenRouter key, and type a real model id in the node. Cost tracking and the spending cap don't cover calls made this way.
- [ ] **Gmail OAuth2 API** (live path only). Pick this type, not the generic "Google OAuth2 API", which sends no scopes and fails with `Missing required parameter: scope`. Needs a Google Cloud OAuth client with the Gmail API enabled, and n8n's redirect URL added to it. While the Google app is in Testing, the sign-in expires after 7 days and has to be renewed.

### 2. Triggers and one shape for both
- [ ] **Webhook** node: POST, path `inbox-process`, Authentication: Header Auth (`frontwise-webhook`), Respond: **Using 'Respond to Webhook' Node**.
  - Body: `{ mode: "test", businessSlug, gmailMessageId, gmailThreadId, fromEmail, fromName?, replyTo?, subject, bodyText, receivedAt, model?, evalCase? }`
  - The eval runner sends a unique `gmailMessageId` per run (`eval-<evalRunId>-<caseId>`), so `/emails` never reports a duplicate.
- [ ] **Gmail Trigger** (live path): poll every minute, **Simplify off** so the full body and the Reply-To come through, **Max Emails per Poll 1** ([D40](DECISIONS.md)) and Search `in:inbox -from:me`. Publish W1 in only one n8n at a time: two would both process the same mailbox.
- [ ] After each trigger, a **Set** node (`From webhook`, `From Gmail`) produces the same fields. For Gmail, map:
  - `mode` = `live`, `businessSlug` = `voltline-fitness`
  - `gmailMessageId` = `id`, `gmailThreadId` = `threadId`
  - `fromEmail` / `fromName` = `from.value[0].address` / `.name`
  - `replyTo` = `replyTo.value[0].address`
  - `subject`, `bodyText` = `text`, `receivedAt` = `date`
  - Check these field names against the trigger's real output.
- [ ] Both Set nodes go into one **No Op** node named `Start`, so every later node reads `$('Start')` fields from a single place.

### 3. Report the run and register the email
- [ ] **HTTP Request** `POST /api/internal/runs`: `{ action: "start", kind: "inbox_agent", externalId: "{{$execution.id}}" }`. Keep `runId`.
  - Don't send tokens or cost from W1. The proxy records every model call itself, so sending them here would count the spend twice.
- [ ] **HTTP Request** `POST /api/internal/emails` with the `Email` fields, plus `source` (`test` in test mode, `gmail` otherwise).
  - Under Options, turn on **Include Response Headers and Status** and **Never Error**, so a 423 doesn't throw.
- [ ] **Switch** on the result:
  - `423` (paused): stop. In test mode, respond `{ paused: true }`.
  - `status == "duplicate"`: stop.
  - Otherwise continue, keeping `emailId`.

### 4. The agent
- [ ] **HTTP Request** `GET /api/internal/prompts/inbox-agent?businessSlug={{businessSlug}}`. Use `body` as the agent's system message.
- [ ] **AI Agent** node.
  - User message: the email's sender, subject and body.
  - Turn on **Require Specific Output Format**, attach a **Structured Output Parser**, and paste the output example from `src/lib/ai/prompts/inbox-agent.md`.
- [ ] Chat model: **Custom Endpoint Chat Model** with credential `frontwise-llm`.
  - Model: By ID, `frontwise`. The proxy replaces it with the model from Settings (or with `x-frontwise-model`).
  - API: Chat Completions. Leave **Send n8n Context Headers** on.
  - **Headers:** `x-frontwise-job` = `inbox_agent` · `x-frontwise-email-id` = `{{emailId}}` · `x-frontwise-model` = `{{model ?? ''}}` · `x-frontwise-eval` = `{{evalCase ?? ''}}`
- [ ] Tool: **HTTP Request Tool** named `knowledge_search`, `POST /api/internal/tools/knowledge-search` with `{ businessSlug, query: <from the model>, limit: 5 }`, credential `frontwise-internal`.
- [ ] *(Optional, later)* Tool `calendar_free_times`: Google Calendar, read-only availability. Don't attach a task-creating tool to the agent. Tasks come from `proposedActions` in step 6.

### 5. Save the classification and check the draft
- [ ] **HTTP Request** `PATCH /api/internal/emails/{{emailId}}` with the agent's `classification`. Keep the returned `status`.
- [ ] **IF** `status == "drafting"` and `draft` isn't null:
  - **HTTP Request** `POST /api/internal/tools/check-draft` with `{ emailId, body: draft.body, citations: draft.citations, to: [replyTo || fromEmail] }`. Set On Error to **Continue (using error output)**, so it still retries. The error output goes to `Pause midway?`: a 423 ends the run as `skipped`, anything else fails it. `/drafts` and `/approvals` work the same way.
  - Leave out `model`: check-draft takes it from the proxy's latest run for this email. Only when you bypass the proxy, send the model id yourself.

### 6. Branch on mode
- [ ] **IF** `mode == "test"` → **Respond to Webhook** (JSON), with nothing sent and nothing created:
  `{ emailId, classification, classifyStatus: status, draft, check: <check-draft response or null>, proposedActions }`
- [ ] **Live:**
  - Check passes → Gmail **Create draft** (in `gmailThreadId`, to `replyTo || fromEmail`, body `draft.body`) → `POST /drafts { draftId: check.draftId, gmailDraftId }` → `POST /approvals { draftId }`.
  - Check fails → `POST /notify` with the subject and every failed check's `reasons`.
  - `spam` or `newsletter` → add the Gmail label `Frontwise-filtered` (create it in Gmail first) and archive by removing `INBOX`.
  - *(Not built yet: needs a Google Tasks credential)* For each `proposedActions` item of type `create_task` → Google Tasks create → `POST /tasks`.
- [ ] Last node on every path: `POST /runs { action: "finish", runId }`, with `status: "skipped"` for a duplicate or paused email. W7 marks a crashed run as failed through `/alerts`.

### 7. Settings and test
- [ ] Workflow settings: **Error workflow = W7**. On every HTTP Request and Gmail node, turn on **Retry On Fail** (3 tries, 2 s wait).
- [ ] Activate the workflow. Then send a test email through the webhook:
  ```bash
  curl -X POST http://localhost:5678/webhook/inbox-process -H "content-type: application/json" -H "x-n8n-secret: $N8N_WEBHOOK_SECRET" \
    -d '{"mode":"test","businessSlug":"voltline-fitness","gmailMessageId":"manual-1","gmailThreadId":"manual-1","fromEmail":"ana@example.test","fromName":"Ana","subject":"Trial class?","bodyText":"Hi, when are trial classes?","receivedAt":"2026-12-13T09:00:00+08:00"}'
  ```
  Check that:
  - the reply is the JSON from step 6
  - the email shows on the Inbox page
  - Runs has the workflow run, plus one model run *(Phase 5: once the proxy is live)*
- [ ] Export the workflow (without credentials) to `n8n/workflows/w1-inbox.json`. After importing it on another machine, pick the credentials, the Gmail label and the error workflow (W7) again.

## W2 step by step

Uses the credentials from W1. Export: `n8n/workflows/w2-send.json`.

- [ ] **Webhook** `POST send-approved-draft`: Header Auth with `N8N_WEBHOOK_SECRET`, Respond = **Using 'Respond to Webhook' Node**.
- [ ] `Run start`: `POST /runs { action: "start", kind: "send_reply", externalId, payload: { draftId } }`.
- [ ] `Get settings`, then an **IF** `Can send?`: `paused` is false **and** `sendLimitReached` is false. Check the spelling: a mistyped field is empty and may count as false, which would turn the check off.
  - **False** → respond **423** (an error, so the worker doesn't count the reply as sent) → finish the run as `skipped`.
- [ ] `Send draft`: n8n's Gmail node can't send an existing draft, so use an **HTTP Request** with the predefined **Gmail OAuth2 API** credential: `POST https://gmail.googleapis.com/gmail/v1/users/me/drafts/send` with `{ "id": gmailDraftId }`. Retry On Fail **off** (the worker retries, and checks the pause and limit each time); On Error = **Continue (using error output)**.
  - **Success** → respond **200** → `POST /sent { draftId, gmailMessageId }` → finish the run.
  - **Error** → respond **502** → report the run as `fail` with Gmail's message.
- [ ] Workflow settings: **Error workflow = W7**. Retry On Fail (3 tries, 2 s wait) on every other HTTP Request node.
- [ ] Publish, then call the webhook with made-up ids. Expect a **502** and a failed `send_reply` run; nothing is sent.
- [ ] Set `N8N_BASE_URL` and recreate the app and worker. **From then on, Approve sends real email.** Webhooks whose workflow doesn't exist yet (`revise-draft`, `assistant-command`, `retry-run`) fail instead of being mocked.
