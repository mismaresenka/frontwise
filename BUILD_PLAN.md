# Frontwise: build plan for the coding agent

> **Frontwise** is a portfolio project: an AI front desk and inbox assistant for small businesses, demoed with a fictional gym, **Voltline Fitness**. It runs locally in Docker and is shown through a screen recording. It is never deployed for public use.

Read this whole file before you write any code. It is the source of truth for scope, architecture and order of work. If something here is unclear or contradicts itself, stop and ask the human. Do not guess.

---

## 0. Rules for the coding agent

1. **Work one phase at a time.** Do not start the next phase until the human approves the current one.
2. **Plan before coding.** At the start of each phase, write `docs/plans/phase-N.md` covering what you'll build, the files you'll touch, open questions and risks. Wait for approval if there are open questions.
3. **Ask, don't assume.** When a requirement is ambiguous, present 2–3 options with trade-offs and a recommendation, then wait.
4. **One branch per phase.** Name it `phase-N-short-name`, use small commits with clear messages (Conventional Commits), and open a pull request into `main` at the end of the phase.
5. **Prove it works before reporting.** Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` before saying a phase is done. Never mark something done without running it.
6. **Never weaken a safety rule or a test** to make something pass. If a test is wrong, explain why and ask.
7. **Tests never send real email or Telegram messages** and never call paid APIs. Mock OpenRouter, n8n and Telegram in tests.
8. **Check current docs before using a library.** Package APIs change. The libraries named here are decisions; the exact function names are not. Pin versions in `package.json`.
9. **Secrets never enter the code or Git.** Every new environment variable goes into `.env.example` (with a fake value) and into `src/env.ts` validation in the same commit.
10. **Keep the docs current:** `README.md`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md` and `docs/DECISIONS.md` (one entry per notable decision: context, options, choice, why).
11. **AI mistakes log.** When the human corrects something you did wrong, add an entry to `docs/AI_LOG.md` with the date, what you did, what was wrong and how it was fixed. This log is part of the portfolio, so be honest and specific.
12. **End-of-phase report**, in this format:
    - What was built
    - How to verify it (exact commands and clicks)
    - Decisions made (linked to `DECISIONS.md`)
    - Known issues and limitations
    - Questions for the human

---

## 1. Project summary

The project has two sides that share one core.

**Inbox assistant (for the business owner), built first**
- New Gmail messages are sorted (booking, question, complaint, invoice, spam, newsletter, other).
- An AI agent drafts replies using only the business's own documents.
- Every draft passes safety checks, then waits for the owner's approval on Telegram.
- Approved replies are sent from Gmail. Emails become tasks, free calendar times are offered and booked, and unanswered sent emails get follow-ups.
- The owner gets a morning briefing on Telegram and can give plain-language commands ("remind me to call Ana at 3pm").

**Front desk (for customers), built later**
- A website chat answers questions from the business's documents with citations, books trial classes, captures leads into GHL and hands off to a human.
- The gym's online signup takes payment through Stripe (test mode), creates the member record and sends access details. It recovers on its own if the membership system is down.

**The shared core:** a knowledge base (document search), safety checks, a dashboard, cost tracking, test sets (evals) and model switching.

### Who does what: n8n and Next.js

| n8n (orchestrator: workflows and the inbox agent) | Next.js (product: UI, data and guardrails) |
| --- | --- |
| Gmail trigger, and reading and sending Gmail | Dashboard: inbox, approvals, tasks, runs, evals, settings |
| The inbox AI Agent (Grok through OpenRouter) | Knowledge base: upload, index and search documents |
| Google Calendar and Google Tasks actions | Safety checks for every draft |
| Schedules: morning briefing, follow-up checker | Front desk chat agent (real-time, streaming) |
| Error workflow and alerts | Telegram bot, running in the worker process |
| GHL sync after a chat ends | Stripe signup flow and membership recovery |
| | Database, audit log, cost tracking, pause switch and limits |

n8n calls Next.js **tool endpoints** (knowledge search, safety check, record keeping). Next.js and the worker call n8n **webhooks** (send an approved draft, revise a draft, assistant commands). Section 6 defines every contract.

**This file covers the Next.js platform.** The n8n workflows are specified in section 7 so both sides agree on the contracts. The human builds them in the n8n editor.

---

## 2. Goals and non-goals

**Goals**
- A working system, recorded in a 5–10 minute screen recording.
- Clean, readable code that reviewers can judge from the GitHub repo.
- Visible reliability: each email handled once, retries, alerts, a pause switch, limits.
- Measurable AI quality: test sets with scores, compared across models.

**Non-goals (do not build)**
- Public deployment, visitor accounts, multiple users or per-visitor limits.
- WhatsApp, or a mobile app.
- Storing card details. Payments go through Stripe Checkout only.
- Real customer data. Everything is fictional or test data.

### 2.1 Brand

**Product: Frontwise**
- Used for the dashboard, the repo name (`frontwise`), the README and the browser tab title.
- The dashboard stays neutral (shadcn/ui defaults) with a simple "Frontwise" text wordmark. It's a tool, not the gym's brand.

**Demo business: Voltline Fitness (fictional)**
- Tagline: "Open late. Show up strong."
- Personality: an energetic, modern gym open 24/7, with staffed hours set in the seed data.
- Use the full name "Voltline Fitness" everywhere. Never shorten it to "Volt", which is a real fitness brand.

| Role | Name | Hex | Use |
| --- | --- | --- | --- |
| Primary | Ink | `#0E0F12` | Text, headers, dark backgrounds |
| Accent | Volt lime | `#C6F432` | Buttons, highlights, links on dark backgrounds |
| Secondary | Slate | `#2A2D34` | Cards and surfaces on dark pages |
| Light | Chalk | `#F4F4F2` | Light page backgrounds |

- **Contrast rule:** put Ink text on Volt lime (buttons), never Volt lime text on Chalk or white, which is unreadable.
- **Tone of voice** (front desk replies, email drafts, seed documents): short, upbeat sentences; first names; no hype, no guarantees, no fitness or medical promises. Example: "Hey Ana, trial classes run Saturdays at 8am and 10am. Want me to book you in?"
- **Logo:** a text wordmark "VOLTLINE FITNESS" in a bold sans-serif with a lime underline, made as an SVG in the repo. No stock images or real photos.
- **Where it appears:** the front desk chat, the join page, email signatures, seed documents and sample emails.
- **Fictional details:** the agent invents the address, phone number and staff names. Make them obviously fictional: no real street addresses, and phone numbers from a reserved test range.

---

## 3. Tech stack (decided)

| Area | Choice | Notes |
| --- | --- | --- |
| Language | TypeScript (strict) | `noUncheckedIndexedAccess` on |
| Web app | Next.js, App Router | Route handlers for APIs, server actions for dashboard forms |
| Package manager | pnpm | |
| UI | Tailwind CSS and shadcn/ui | Simple, clean dashboard |
| Database | Supabase, running locally through the Supabase CLI (Postgres, pgvector, Auth) | Started with `supabase start` |
| ORM | Drizzle ORM and drizzle-kit migrations | Supports the pgvector `vector` column type and HNSW indexes |
| Validation | zod | At every boundary: API input, env, AI structured output |
| AI gateway | OpenRouter (OpenAI-compatible API) | Default model `x-ai/grok-4.3`; each job's model is a setting |
| AI SDK in Next.js | Vercel AI SDK with the OpenRouter provider | Used for streaming chat, tool calls and structured output. Check current docs. |
| Embeddings | Ollama in Docker with `nomic-embed-text` (768 dimensions) | Free and local. Keep it behind an interface so the provider can change. |
| Job queue | pg-boss (a Postgres-backed queue) | Retries, backoff, scheduled jobs, dead letters |
| Telegram | grammY, using long polling in the worker | No public URL needed |
| Orchestrator | n8n (Docker, self-hosted) | Built in the n8n editor; workflows exported to `/n8n/workflows` |
| CRM | GoHighLevel API v2 (developer sandbox) | Phase 7 |
| Payments | Stripe (test mode) and the Stripe CLI for local webhooks | Phase 8 |
| Tests | Vitest; msw for HTTP mocks | Playwright smoke test optional in Phase 9 |
| CI | GitHub Actions | lint, typecheck, test, build; no secrets needed |
| Logging | pino (structured JSON) | Plus the `runs` table for anything shown in the dashboard |

**Model defaults** (all editable in Settings):

| Job | Default model | Where it runs |
| --- | --- | --- |
| Inbox agent: sort and draft | `x-ai/grok-4.3` | n8n |
| Draft revision | `x-ai/grok-4.3` | n8n |
| Safety review (second model) | A different provider from the drafting model, picked from OpenRouter's model list (for example, a Claude model) | Next.js |
| Front desk chat | `x-ai/grok-4.3` | Next.js |
| Morning briefing summary | `x-ai/grok-4.3` | n8n |

Prices on OpenRouter as of 2026-12-09 (verify before relying on them): Grok 4.3 costs $1.25 per 1M input tokens and $2.50 per 1M output tokens; Grok 4.7 costs $2.00 and $6.00. Use the cost OpenRouter reports for each request when it is available. Otherwise compute it from a price table in `src/config/models.ts`.

---

## 4. Local environment

Everything runs locally. Nothing is deployed.

**Started with the Supabase CLI** (manages its own Docker containers): Postgres with pgvector, Auth and Studio. Default local ports: API 54321, database 54322, Studio 54323.

**`docker-compose.yml` services:**

| Service | Purpose | Phase |
| --- | --- | --- |
| `app` | Next.js dev server on port 3000 | 0 |
| `worker` | Node process: pg-boss jobs and the Telegram bot | 4 (scaffold it in 0) |
| `ollama` | Embeddings; pull `nomic-embed-text` on first start | 2 |
| `n8n` | n8n on port 5678 with a persistent volume (skip if the human uses an existing instance) | 3 |
| `membership-mock` | A fake membership system with an on/off switch | 8 |
| `stripe-cli` | Forwards Stripe webhooks to the app (Compose profile `payments`) | 8 |

The containers reach Supabase on the host through `host.docker.internal`. On Linux, add `extra_hosts: ["host.docker.internal:host-gateway"]`.

**Scripts** (in `package.json`):
- `pnpm dev:up` starts Supabase and Compose. `pnpm dev:down` stops both.
- `pnpm db:generate`, `pnpm db:migrate`, `pnpm db:seed`
- `pnpm eval:inbox`, `pnpm eval:frontdesk`
- `pnpm demo:reset` (Phase 9)

The README must take someone from a fresh clone to a running app in documented steps.

---

## 5. Data model (Drizzle)

Every table has `id` (uuid), `created_at` and `updated_at`. Every business-owned table has `business_id`. Key columns:

**Core**
- `businesses`: name, slug, industry, timezone, email_signature, settings (jsonb: banned phrases, allowed link domains, follow-up days)
- `app_settings` (one row): `assistant_paused` (bool), `daily_send_limit`, `daily_spend_cap_usd`, `models` (jsonb: job → model id), `fault_injection` (jsonb, development only)

**Knowledge base**
- `documents`: business_id, title, source_type (pdf | md | txt | csv), file_path, status (pending | indexed | failed), error
- `document_chunks`: document_id, business_id, chunk_index, content, heading_path, token_count, `embedding vector(768)`, `tsv tsvector` (generated from content). HNSW index on `embedding` with cosine distance and a GIN index on `tsv`.

**Inbox**
- `inbound_emails`: business_id, `gmail_message_id` (**unique**), gmail_thread_id, from_email, from_name, to_emails, cc_emails, subject, body_text, received_at, category, urgency, needs_reply, summary, extracted (jsonb), status, source (gmail | test)
- `drafts`: email_id, version, body_text, citations (jsonb: chunk_id and quote), model, prompt_version, status, check_result (jsonb), gmail_draft_id, revision_instructions
- `approvals`: draft_id, telegram_chat_id, telegram_message_id, decision (approve | edit | reject), decided_at
- `sent_messages`: draft_id, gmail_message_id, sent_at, follow_up_due_at, follow_up_status (pending | replied | task_created | cancelled)
- `tasks`: business_id, source_email_id, title, notes, due_at, status, google_task_id
- `calendar_events`: business_id, source_email_id, title, starts_at, ends_at, google_event_id

**Operations**
- `runs`: kind (inbox_agent | revise | assistant_command | briefing | follow_up_check | safety_review | front_desk_chat | eval | signup), source (n8n | nextjs | worker), external_id (n8n execution id), email_id, status (started | succeeded | failed | skipped), model, tokens_in, tokens_out, cost_usd, latency_ms, error, payload (jsonb, kept so a run can be retried)
- `alerts`: run_id, level, message, delivered_at
- `prompts`: name, version, body (seeded from `src/lib/ai/prompts/*.md`; n8n fetches them, so prompts live in Git)

**Evals**
- `eval_runs`: suite (inbox | frontdesk), model, started_at, finished_at, totals (jsonb)
- `eval_results`: eval_run_id, case_id, passed, scores (jsonb), output (jsonb), cost_usd, latency_ms

**Front desk (Phase 6)**
- `conversations`: business_id, channel (web | ghl_sms | ghl_webchat), visitor_name, visitor_email, status, ghl_contact_id
- `messages`: conversation_id, role, content, citations (jsonb), tool_calls (jsonb)
- `unanswered_questions`: business_id, question, conversation_id, resolved

**Signups (Phase 8)**
- `signups`: business_id, email, name, plan, stripe_checkout_session_id (**unique**), stripe_event_id, status (payment_received | member_pending | member_created | access_sent | failed), membership_member_id, attempts, last_error

**Status flow for `inbound_emails`:**
`received → classified → (no_reply_needed | spam) | drafting → held | awaiting_approval → approved → sent`, plus `rejected` and `failed`.

---

## 6. Contracts between n8n and Next.js

Put every payload in `src/lib/contracts/*.ts` as a zod schema and document it in `docs/CONTRACTS.md`. Both directions are authenticated with a shared secret.

- **n8n → Next.js:** header `x-internal-secret: $INTERNAL_API_SECRET`. All routes under `/api/internal/*` reject requests without it (401).
- **Next.js and worker → n8n:** header `x-n8n-secret: $N8N_WEBHOOK_SECRET`. The n8n Webhook nodes use Header Auth.
- **Pause switch:** when `assistant_paused` is true, every internal endpoint that would lead to sending returns `423` with `{ "paused": true }`, and n8n stops that run.

### Next.js endpoints that n8n calls

| Method and path | Purpose | Key response |
| --- | --- | --- |
| `POST /api/internal/emails` | Register an incoming email. Idempotent on `gmail_message_id`. | `{ status: "new" \| "duplicate", emailId }` |
| `PATCH /api/internal/emails/:id` | Save the classification | `{ ok }` |
| `POST /api/internal/tools/knowledge-search` | Document search for the agent | `{ results: [{ chunkId, content, heading, score }] }` |
| `POST /api/internal/tools/check-draft` | Run the safety checks | `{ verdict: "pass" \| "fail", checks: [...], review: {...} }` |
| `POST /api/internal/drafts` | Record a draft (with gmail_draft_id once saved) | `{ draftId, status }` |
| `POST /api/internal/approvals` | Ask the owner to approve on Telegram (queues a worker job) | `{ approvalId }` |
| `POST /api/internal/sent` | Record a sent reply and schedule its follow-up | `{ ok }` |
| `GET /api/internal/follow-ups/due` | Sent replies whose follow-up is due | `{ items: [...] }` |
| `PATCH /api/internal/follow-ups/:id` | Mark one as replied, task_created or cancelled | `{ ok }` |
| `POST /api/internal/tasks`, `POST /api/internal/events` | Mirror tasks and events n8n created in Google | `{ id }` |
| `GET /api/internal/approvals/pending` | Pending approvals, for the morning briefing | `{ items: [...] }` |
| `GET /api/internal/prompts/:name` | Current prompt text and version | `{ name, version, body }` |
| `POST /api/internal/runs` | Report a run's start, finish or failure (tokens, cost, error) | `{ runId }` |
| `POST /api/internal/notify` | Send the owner a Telegram message (briefing, notice) | `{ ok }` |
| `POST /api/internal/alerts` | Report a failure; the worker sends a Telegram alert | `{ ok }` |
| `GET /api/internal/settings` | Pause state, limits and model ids per job | `{ paused, models, ... }` |

### n8n webhooks that Next.js and the worker call

| Webhook | Called when | Payload |
| --- | --- | --- |
| `inbox-process` | Test mode only: the eval runner sends a sample email through the agent | Email fields and `mode: "test"`. Responds synchronously with the classification and draft; no Gmail actions. |
| `send-approved-draft` | The owner taps Approve | `{ draftId, gmailDraftId, threadId }` |
| `revise-draft` | The owner taps Edit and sends instructions | `{ draftId, emailId, instructions }` |
| `assistant-command` | The owner sends a free-text command to the bot | `{ text, chatId }`. Responds with `{ reply }`. |
| `retry-run` | The dashboard's Retry button | `{ runId, kind, payload }` |
| `chat-ended` (Phase 7) | A front desk conversation ends with a lead | `{ conversationId, ghlContactId, summary, tags }` |

### Example: the inbox agent's structured output (n8n → Next.js)

```json
{
  "classification": {
    "category": "booking",
    "urgency": "normal",
    "needsReply": true,
    "summary": "Asks to book a trial class on Saturday morning.",
    "extracted": { "names": ["Ana"], "requestedTimes": ["Saturday morning"], "amounts": [] },
    "confidence": 0.86
  },
  "draft": {
    "body": "Hi Ana, ...",
    "citations": [{ "chunkId": "…", "quote": "Trial classes run Saturday 8am and 10am" }]
  },
  "proposedActions": [{ "type": "create_task", "title": "Confirm Ana's trial class", "dueAt": "…" }]
}
```

---

## 7. n8n workflows (built by the human; listed here so the contracts match)

Every workflow reports start, finish and errors to `POST /api/internal/runs`. Gmail and HTTP Request nodes use n8n's retry-on-fail setting. Exported JSON goes in `/n8n/workflows/` without credentials.

| # | Workflow | Trigger | Steps |
| --- | --- | --- | --- |
| W1 | Inbox: new email | Gmail Trigger (polling) and the `inbox-process` webhook (test mode) | Register email (stop on duplicate or paused) → AI Agent (model from settings, prompt from `/prompts/inbox-agent`; tools: knowledge search over HTTP, calendar free times, create task) → save classification → if a reply is needed: check-draft → **pass:** Gmail create draft → record draft → request approval; **fail:** record as held → notify the owner with the reasons. Spam and newsletters get a label and are archived. Test mode skips every Gmail action and responds with the result. |
| W2 | Send approved draft | `send-approved-draft` webhook | Check the pause switch and the daily send limit → Gmail send the draft in its thread → `POST /sent` → report run |
| W3 | Revise draft | `revise-draft` webhook | AI Agent with the instructions → check-draft → update the Gmail draft → record a new draft version → request approval |
| W4 | Assistant command | `assistant-command` webhook | AI Agent with Calendar and Tasks tools → mirror created items to Next.js → respond with the reply text |
| W5 | Morning briefing | Schedule, 07:00 in the business timezone | Today's calendar events, open tasks and pending approvals → short AI summary → `POST /notify` |
| W6 | Follow-up checker | Schedule, hourly | `GET /follow-ups/due` → check each Gmail thread for a reply → replied: mark it; no reply: create a Google Task, mirror it, notify the owner |
| W7 | Error workflow | Error Trigger (set as the error workflow for W1–W6) | `POST /alerts` with the workflow name, node, error and execution id |
| W8 | Chat ended (Phase 7) | `chat-ended` webhook | Add tags and a note to the GHL contact, which starts GHL's follow-up workflows |

---

## 8. Safety checks (`POST /api/internal/tools/check-draft`)

A draft passes only if **every** rule passes **and** the model review passes. Store every result in `drafts.check_result`. Each rule is a pure function with unit tests in `src/lib/safety/`.

**Rules (no AI involved):**
1. **Recipient:** the reply goes to the original sender (or their Reply-To). No new addresses, no added CC or BCC.
2. **No attachments.**
3. **Grounded facts:** every money amount, percentage, date, time, phone number and URL in the draft must appear in the cited chunks or the original email. Extract them with regex and normalize them before comparing.
4. **Links:** only domains on the business's allowlist.
5. **Shape:** within the length limits, no placeholders like `[Name]` or `{{…}}`, and the business's signature is present.
6. **Banned phrases:** per-business list (for example, guarantees, "refund approved", legal or medical advice).
7. **Category rule:** complaints, refund requests and invoices are always held for the owner, never sent through the normal flow.

**Model review:** a model from a different provider than the drafting model reads the email, the draft and the cited chunks. It returns `{ verdict, issues: [{ type, quote, reason }] }`, with types `made_up_fact`, `wrong_tone`, `promise`, `privacy`, `other`. Any issue fails the draft.

**Limits** enforced in Next.js: the pause switch, the daily send limit (checked when approving and again before sending), and the daily spending cap (checked before every AI call made by Next.js; n8n reads it through `/settings`).

---

## 9. Phases

Each phase ends with its acceptance criteria met and the end-of-phase report (rule 12).

### Phase 0: Foundation

**Build**
- Next.js app (App Router, TypeScript strict), pnpm, Tailwind, shadcn/ui, ESLint, Prettier, Vitest.
- `src/env.ts`: validates every environment variable with zod at startup and fails fast with a clear message.
- Supabase CLI config; Drizzle config; first migration (`businesses`, `app_settings`); seed Voltline Fitness using the brand details in section 2.1 (timezone from the open questions).
- `docker-compose.yml` with `app` and a scaffolded `worker`.
- One owner login with Supabase Auth (email and password; sign-up disabled; owner account created by the seed script).
- App shell: sidebar with Overview, Inbox, Approvals, Tasks, Knowledge, Runs, Evals and Settings. Empty states are fine for now.
- GitHub Actions: install, lint, typecheck, test, build.
- Docs skeleton: `README.md`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md`, `docs/DECISIONS.md`, `docs/AI_LOG.md`.

**Done when**
- A fresh clone running the README steps reaches a logged-in dashboard at `localhost:3000`.
- CI is green on the pull request.

### Phase 1: Data model and internal API base

**Build**
- All tables from section 5, except the Phase 6 and Phase 8 tables.
- Middleware for `/api/internal/*`: secret header check, zod validation, consistent error format, request id.
- `runs` logging helpers; cost calculation; `app_settings` reads and writes.
- Endpoints: `/emails` (idempotent), `/runs`, `/settings`, `/notify` and `/alerts` (these just queue jobs for now), `/prompts/:name`.
- Settings page: pause switch, daily send limit, daily spending cap, model per job.
- Runs page: list with filters (kind, status), run detail, a Retry button (it calls `retry-run`; mock it until n8n exists).
- `scripts/http/*.http` (or curl scripts) that imitate n8n's calls.

**Done when**
- Posting the same email twice returns `duplicate` the second time and creates only one row (integration test).
- Calls without the secret get 401; a paused assistant returns 423 where required (tests).

### Phase 2: AI layer and knowledge base

**Build**
- `src/lib/ai/`: OpenRouter client, model registry (job → model from settings), a wrapper that logs every call to `runs` (tokens, cost, latency), enforces the spending cap and applies timeouts. Use one fallback model per job when the primary errors.
- `src/lib/ai/prompts/*.md`: versioned prompts, seeded into `prompts`.
- Embeddings interface; Ollama implementation; `ollama` added to Compose.
- Document ingestion: upload (pdf, md, txt, csv) → extract text → split into chunks by heading (about 500–800 tokens, small overlap, keeping the heading path) → embed → store. Re-index and delete.
- Hybrid search: vector similarity plus Postgres full-text search, merged with reciprocal rank fusion. Filter by business.
- `POST /api/internal/tools/knowledge-search`.
- Knowledge page: upload, list with status, re-index, and a "test a search" box showing the ranked chunks.
- Seed data: the gym's documents, deliberately a bit messy. Include a pricing table, a class timetable, membership terms, a cancellation policy, an FAQ, and an **outdated** policy that conflicts with the current one (marked with an older date).

**Done when**
- 10 seeded test queries return the right chunk in the top 3 (a test that runs against the real local Ollama, outside CI).
- The current policy outranks the outdated one for the conflicting query.

### Phase 3: Inbox pipeline (the Next.js side)

**Build**
- The remaining internal endpoints in section 6 for the inbox: classification, drafts, approvals (queue only), sent, follow-ups, tasks, events, pending approvals.
- The safety check endpoint and every rule in section 8, plus the model review.
- Inbox page: list (category, urgency, status, received time) with filters; email detail showing the original, each draft version, citations, the safety results, and a timeline of the runs.
- Approvals page: pending drafts with Approve and Reject buttons, a fallback to Telegram.
- Tasks page: tasks mirrored from Google.
- `n8n` added to Compose; `docs/CONTRACTS.md` complete for W1–W7.

**Done when**
- Unit tests cover every safety rule, including tricky cases: a price not in the documents, an added CC, a placeholder left in, a complaint.
- An end-to-end script that imitates n8n takes a sample email from registered to awaiting approval.

### Phase 4: Worker and Telegram bot

**Build**
- Worker process: pg-boss queues `telegram.send`, `approval.decided`, `alerts.notify`, each with retries and backoff.
- grammY bot using long polling. Only `TELEGRAM_OWNER_CHAT_ID` is answered; everyone else is ignored and logged.
- Approval message: the sender, subject, a short summary of the email, the draft, and inline buttons **Approve**, **Edit**, **Reject**. Callback data uses short ids (Telegram limits it to 64 bytes).
  - Approve → record the decision → call `send-approved-draft`.
  - Edit → the bot asks what to change → call `revise-draft` → the new draft arrives as a new approval message.
  - Reject → record it; the email stays in the dashboard.
- Free text → `assistant-command` → reply with its answer.
- Commands: `/status` (paused or not, today's counts, today's spend), `/pause`, `/resume`.
- Deliver queued `/notify` and `/alerts` messages.
- Skip Telegram updates that were already handled (keyed by `update_id`).

**Done when**
- A test with mocked Telegram and n8n covers approve, edit and reject.
- A manual check against the real bot works, with steps written in the phase report.

### Phase 5: Reliability, evals and the failure switch

**Build**
- Failed jobs after their final retry: marked failed in `runs`, an alert sent, and retryable from the Runs page.
- Pause switch and limits enforced everywhere they apply; covered by tests.
- **AI proxy endpoint** (`/api/llm/v1/chat/completions`, OpenAI-compatible): n8n's model node can point at it instead of OpenRouter directly. It forwards to OpenRouter, logs tokens and cost to `runs`, and enforces the pause switch and spending cap. Support streaming passthrough. Discuss with the human before building it if it adds too much risk.
- Eval runner `pnpm eval:inbox --model <id>`: sends each case in `evals/inbox.jsonl` (30 emails) to the `inbox-process` webhook in test mode. It scores category accuracy, facts that must appear, facts that must not appear, and the expected safety verdict. Results go to `eval_runs` and `eval_results`, plus `evals/results/<date>-<model>.json` and a Markdown summary.
- Evals page: past runs, scores per model, cost per email, average latency, and a side-by-side comparison of two runs.
- The 30 test emails include tricky ones: an angry customer, a refund request, a price that isn't in the documents, a reply in another language, an email asking for another member's details, and spam.
- Failure switch (`app_settings.fault_injection`, only when `NODE_ENV !== "production"`): force failures in chosen steps (`knowledge_search`, `check_draft`, `telegram_send`) so the recording can show retries and alerts.
- Overview page: today's emails, drafts awaiting approval, sent, held, failures and spend.

**Done when**
- `pnpm eval:inbox` runs against at least two models and the Evals page shows the comparison.
- Turning on a fault shows retries, a failed run, a Telegram alert, and a successful manual retry.

### Phase 6: Front desk chat

**Build**
- A public chat page per business at `/b/[slug]/chat`, streaming answers with citations.
- Agent tools: `search_knowledge`, `get_free_slots`, `book_appointment`, `capture_lead`, `handoff_to_human`. Booking and leads write to the local database for now; Phase 7 moves them to GHL.
- Rules: answer only from the documents; when the answer isn't there, say so, offer a handoff, and record it in `unanswered_questions`. Never quote prices that aren't in the documents. Never ask for card details.
- Conversations page; Unanswered questions page.
- `pnpm eval:frontdesk` with 30 questions in `evals/frontdesk.jsonl`.

**Done when**
- The front desk test set runs and the scores show on the Evals page.
- A booking made through chat shows up in the dashboard.

### Phase 7: GHL integration

**Build**
- GHL client: Private Integration Token, location id, API v2 base URL and version header. Check the current API docs.
- `get_free_slots` and `book_appointment` use the GHL calendar; `capture_lead` upserts the contact and creates an opportunity in a pipeline.
- When a conversation ends with a lead, call the `chat-ended` webhook (W8).
- Optional: GHL inbound webhooks for appointment status, through a Cloudflare tunnel. Confirm with the human first.

**Done when**
- A chat booking appears as an appointment, a contact and an opportunity in the GHL sandbox.

### Phase 8: Online signup with Stripe (gym)

**Build**
- Join page with plans; Stripe Checkout in test mode.
- Webhook route: verify the Stripe signature using the raw body; ignore events already processed (unique event id).
- Signup state machine (section 5) run by worker jobs: create the member in `membership-mock` with retries and backoff → send the access email (through n8n or a local mail catcher; decide with the human) → `access_sent`.
- The customer's confirmation page always says what is happening ("Payment received. Your access details are on their way by email.").
- `membership-mock` service: a small HTTP server with an on/off switch, so the outage can be shown.
- An alert when a signup has been pending longer than a set time; a reconciliation job that finds stuck signups.

**Done when**
- With the mock switched off, a paid signup waits, alerts, then completes by itself once the mock is back on, with exactly one member record and one email.

### Phase 9: More businesses and the recording kit

**Build**
- Seed a dental clinic and a real estate office with their own documents; add a business switcher.
- `pnpm demo:reset`: restores all seed data so every recording take starts clean.
- `docs/RECORDING.md`, the scene checklist:
  1. An email arrives, Grok drafts the reply, and the safety check runs.
  2. You approve on Telegram, and the follow-up task appears.
  3. A failure is switched on, retried, alerted, and recovered.
  4. A front desk chat books a trial class into GHL.
  5. The dashboard shows costs and test scores, with the model comparison.
- README polish: what it is, the architecture diagram, how n8n and Next.js split the work, setup, test scores, the model comparison table, and links to `AI_LOG.md` and `DECISIONS.md`.

**Done when**
- A fresh clone, following the README, reaches a fully seeded demo; the recording checklist can be run start to finish.

---

## 10. Repository layout

```
.
├── src/
│   ├── app/
│   │   ├── (auth)/login/
│   │   ├── (dashboard)/            overview, inbox, approvals, tasks, knowledge, runs, evals, settings
│   │   ├── b/[slug]/chat/          front desk (Phase 6)
│   │   ├── b/[slug]/join/          signup (Phase 8)
│   │   └── api/
│   │       ├── internal/           endpoints n8n calls (section 6)
│   │       ├── llm/v1/             AI proxy (Phase 5)
│   │       ├── chat/               front desk streaming (Phase 6)
│   │       └── stripe/webhook/     (Phase 8)
│   ├── lib/
│   │   ├── ai/                     client, models, prompts/, tools/
│   │   ├── rag/                    ingest, chunk, embed, search
│   │   ├── safety/                 rules and model review
│   │   ├── contracts/              zod schemas for every payload
│   │   ├── db/                     schema.ts, client, queries
│   │   ├── n8n/                    webhook client
│   │   ├── ghl/                    (Phase 7)
│   │   └── stripe/                 (Phase 8)
│   ├── worker/                     index.ts, jobs/, telegram/
│   ├── config/models.ts
│   └── env.ts
├── evals/                          inbox.jsonl, frontdesk.jsonl, run.ts, results/
├── seed/                           businesses/, documents/, sample-emails/
├── n8n/workflows/                  exported workflow JSON (no credentials)
├── services/membership-mock/       (Phase 8)
├── scripts/http/                   requests that imitate n8n
├── docs/                           ARCHITECTURE, CONTRACTS, DECISIONS, AI_LOG, RECORDING, plans/
├── supabase/                       Supabase CLI config and migrations
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 11. Environment variables (`.env.example`)

```bash
# App
APP_BASE_URL=http://localhost:3000
NODE_ENV=development

# Supabase (local, from `supabase status`)
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=replace-me
SUPABASE_SERVICE_ROLE_KEY=replace-me

# AI
OPENROUTER_API_KEY=replace-me
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
AI_DEFAULT_MODEL=x-ai/grok-4.3
EMBEDDINGS_BASE_URL=http://ollama:11434
EMBEDDINGS_MODEL=nomic-embed-text
EMBEDDINGS_DIM=768

# n8n <-> Next.js
N8N_BASE_URL=http://n8n:5678
N8N_WEBHOOK_SECRET=replace-me
INTERNAL_API_SECRET=replace-me

# Telegram
TELEGRAM_BOT_TOKEN=replace-me
TELEGRAM_OWNER_CHAT_ID=replace-me

# GHL (Phase 7)
GHL_PRIVATE_TOKEN=replace-me
GHL_LOCATION_ID=replace-me
GHL_CALENDAR_ID=replace-me

# Stripe (Phase 8)
STRIPE_SECRET_KEY=sk_test_replace-me
STRIPE_WEBHOOK_SECRET=whsec_replace-me
MEMBERSHIP_MOCK_URL=http://membership-mock:4010
```

Gmail, Google Calendar and Google Tasks credentials live only in n8n. The Next.js app never holds Google tokens.

---

## 12. Definition of done (every phase)

- Lint, typecheck, tests and build pass locally and in CI.
- New environment variables are in `.env.example` and `src/env.ts`.
- New endpoints and payloads are in `docs/CONTRACTS.md` with zod schemas.
- Notable decisions are in `docs/DECISIONS.md`; corrections are in `docs/AI_LOG.md`.
- The README still takes a fresh clone to a working app.
- The end-of-phase report has been posted, and the human has approved it.

---

## 13. Open questions for the human (ask before the phase that needs them)

1. Business timezone for the demo; Australia/Sydney suits the gym demo (Phase 0).
2. Which model the safety review uses (Phase 3).
3. Whether to build the AI proxy endpoint, or have n8n call OpenRouter directly and report tokens itself (Phase 5).
4. How the access email is sent in Phase 8: through n8n and Gmail, or a local mail catcher (Phase 8).
5. Whether to add GHL inbound webhooks through a tunnel (Phase 7).
6. Names and brands for the dental clinic and real estate demo businesses (Phase 9).
