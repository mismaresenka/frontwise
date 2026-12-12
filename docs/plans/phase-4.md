# Phase 4: Worker and Telegram bot

Branch: `phase-4-worker-telegram` · Status: **approved 2026-12-13** ("approved, go with your recommendations"): Q1 A, Q2 A

## Goal

The worker process becomes real: pg-boss consumers with retries and backoff, and a grammY bot (long polling) through which the owner approves, edits and rejects drafts, gives free-text commands, and receives briefings and alerts (BUILD_PLAN §9, Phase 4).

**Done when**
- A test with mocked Telegram and n8n covers approve, edit and reject.
- A manual check against the real bot works. The exact steps go in the phase report.

## What I'll build

1. **Worker runtime (`src/worker/`)**
   - One pg-boss instance with supervision and scheduling on. Next.js stays send-only.
   - Consumers for the three BUILD_PLAN queues, each with retries and exponential backoff:
     - `telegram.send`
     - `approval.decided`
     - `alerts.notify`
   - The bot runs in the same process.
   - On SIGINT and SIGTERM, the worker stops the bot and pg-boss gracefully.
2. **Typed job payloads (`src/lib/contracts/jobs.ts`)**
   - Each queue gets a zod schema. `telegram.send` becomes a discriminated union:
     - `{ kind: "approval", approvalId }`
     - `{ kind: "notify", text }`
     - `{ kind: "decision_update", approvalId }`
   - Today `/notify` enqueues `{ text }` with no `kind`. I'll fix that, and the worker parses every job before it acts.
   - `QUEUES` in `src/lib/queue.ts` gains `approval.decided`.
3. **The approval message.** It shows the sender, the subject, the email's short summary and the draft, with inline buttons **Approve**, **Edit** and **Reject**.
   - Callback data is `ap:<approvalId>`, `ed:<approvalId>` or `rj:<approvalId>`. At about 39 bytes, that's under Telegram's 64-byte limit.
   - The message id is saved in `approvals.telegram_message_id`.
4. **Approve and Reject buttons**
   - Both reuse `approveDraft()` and `rejectDraft()` from Phase 3, so the pause switch, the daily send limit and "decide only once" behave the same as on the dashboard.
   - The original message is then edited to show the outcome ("✅ Approved, sending…", "❌ Rejected") and its buttons are removed.
   - A button tapped after the draft was decided elsewhere (for example on the dashboard) gets the answer "This draft is no longer waiting for approval."
5. **Edit button**
   - The bot asks "What should I change?" (Q2).
   - Your reply is saved as `drafts.revision_instructions`, the approval is recorded as `decision: "edit"`, and the email moves to `drafting`.
   - The bot then calls `revise-draft` with `{ draftId, emailId, instructions }`. W3 records the new version, which marks the old one `superseded`, and asks for approval again. The new draft therefore arrives as a new approval message.
6. **Free text** → `assistant-command` with `{ text, chatId }` → the bot replies with n8n's `{ reply }`. While n8n is mocked, it says so.
7. **Commands**
   - `/status`: whether the assistant is paused, today's counts (received, awaiting approval, sent, held), today's spend (the sum of `runs.cost_usd` for today in the business timezone) and the send limit.
   - `/pause` and `/resume`: flip `app_settings.assistant_paused` through the existing settings helpers.
   - `/start` and `/help`: a short list of commands.
8. **Delivery of `/notify` and `/alerts`**
   - The notify text is sent as given.
   - Alerts are loaded from the `alerts` table, sent with their level, and get `delivered_at` set. If `delivered_at` is already set, the job skips, so a retry doesn't send the alert twice.
9. **Owner-only and handled-once**
   - Updates from any chat other than `TELEGRAM_OWNER_CHAT_ID` are ignored and logged (pino, with the chat id and username).
   - Each `update_id` is inserted into a new `telegram_updates` table (unique) before it's handled, so a duplicate is skipped.
10. **Environment:** `TELEGRAM_BOT_TOKEN` and `TELEGRAM_OWNER_CHAT_ID` go into `.env.example` and `src/env.ts` in the same commit.
11. **Tests (Vitest; no real Telegram or n8n)**
    - The bot is built with a fixed `botInfo`, so it never calls `getMe`. Fake updates go through `bot.handleUpdate()`, and an API transformer records every outgoing Telegram call instead of sending it. n8n is mocked with msw.
    - Covered cases:
      - approve, edit and reject, end to end against the test database
      - a stale button
      - Approve while paused and at the send limit
      - a stranger's message is ignored
      - a duplicate `update_id`
      - `/status`, `/pause` and `/resume`
      - notify and alert delivery, including the skip on retry
      - long text is truncated and escaped

## Open questions

### Q1. Should Approve send through a worker job (`approval.decided`) or call n8n directly?
Today `approveDraft()` calls the W2 webhook inside the click. If n8n is down, the approval stands but the send is lost: the message says "retry", but nothing retries it.

- **A.** Approve records the decision and enqueues `approval.decided`. The worker calls `send-approved-draft` with pg-boss retries and backoff, then updates the Telegram message. The dashboard and Telegram both use this path.
  - The click answers immediately ("Approved. Sending it through n8n.").
  - A brief n8n outage heals by itself.
  - This matches the BUILD_PLAN queue list.
- B. The same, but only for Telegram; the dashboard keeps calling n8n directly. This leaves two ways of sending to maintain.
- C. Keep it synchronous everywhere and drop the `approval.decided` queue. This is simpler, but a failed send needs a manual retry.

**Recommendation: A.** Marking the run failed and alerting after the final retry is Phase 5 (see "Out of scope").

### Q2. How the bot knows which draft your "what to change" reply belongs to
- **A.** The bot's question is sent with Telegram's *force reply*, which opens a reply to that message on your phone. The question's message id is stored in the database against the approval. When you reply to it, the reply's `reply_to_message` points to exactly one draft. Free text that isn't such a reply goes to `assistant-command`.
  - It survives a worker restart.
  - It stays unambiguous with several drafts open.
- B. After Edit, the next message you send, whatever it is, becomes the instructions. That state is stored per chat in the database, and `/cancel` clears it. You don't have to reply to a specific message, but any free-text command you send by mistake becomes revision instructions.

**Recommendation: A.**

## Decided without asking (tell me if you disagree)

- **The Telegram variables are optional in `src/env.ts`**, so `pnpm build`, CI and the Next.js app don't need them.
  - If they're unset, the worker logs a clear warning, doesn't start the bot, and doesn't consume `telegram.send` or `alerts.notify`. Those jobs wait in the queue until a token is set. Nothing is dropped or reported as sent.
  - `approval.decided` still runs.
  - Failing fast would instead crash-loop the `worker` container on a fresh clone without a bot.
- **HTML parse mode.** Email content, which can't be trusted, is HTML-escaped. MarkdownV2 is avoided because its escaping rules break on ordinary email text. Messages are cut to fit Telegram's 4096-character limit, with "…(truncated, full draft in the dashboard)".
- **While a revision runs, the old draft stays `awaiting_approval`.** Its Telegram buttons are removed, but the dashboard can still approve it if W3 fails. When W3 posts the new version, the existing `/drafts` logic marks the old one `superseded`.
- **No double sends on retry:**
  - An approval message is skipped if `telegram_message_id` is already set.
  - An alert is skipped if `delivered_at` is set.
  - A retried `send-approved-draft` is safe because Gmail deletes a draft once it's sent, so a second send of the same `gmailDraftId` fails instead of sending again. `docs/CONTRACTS.md` will say that W2 must not re-create the draft.
- **Long polling with grammY's built-in `bot.start()`**, one update at a time. That's enough for one owner, so I won't add `@grammyjs/runner`.
- **No `@grammyjs/auto-retry`:** pg-boss retries cover failed sends, and a single owner won't hit Telegram's rate limits.
- **Dashboard decisions also update Telegram:** a `decision_update` job edits the approval message, so stale buttons disappear.
- **Pinned versions:** `grammy` 1.48.0 (latest on npm, checked 2026-12-13). pg-boss stays at 12.41.0.

## Out of scope (later phases)

- After the final retry: marking the run failed in `runs`, sending an alert, and retrying from the Runs page. That's Phase 5.
- Fault injection for `telegram_send` (Phase 5).
- The n8n workflows W2–W4 themselves; you build those in the n8n editor. Until they exist, the webhooks stay mocked and the bot says so.

## Files I'll touch

- **New:**
  - `src/worker/boss.ts`
  - `src/worker/jobs/{telegram-send,approval-decided,alerts-notify}.ts`
  - `src/worker/telegram/{bot,handlers,format,owner,dedupe}.ts`
  - `src/lib/contracts/jobs.ts`
  - `src/lib/inbox/revise.ts` and `src/lib/inbox/status.ts` (the `/status` numbers)
  - migration `0005` (`telegram_updates`, plus the edit-prompt message id on `approvals`)
  - tests next to each file
- **Changed:**
  - `src/worker/index.ts`
  - `src/lib/queue.ts`
  - `src/lib/inbox/approve.ts` (Q1; an `edit` decision)
  - `src/app/api/internal/notify/route.ts`
  - `src/lib/db/schema.ts`
  - `src/env.ts` and `.env.example`
  - `package.json` (adds `grammy`)
  - `docker-compose.yml`, if the worker needs changes
  - `README.md` (how to create the bot and find your chat id), `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md` and `docs/DECISIONS.md`

## Risks

- **Two processes polling:** only one process may long-poll a bot token. If `pnpm worker` runs on the host while the Compose `worker` is up, Telegram returns 409 Conflict. The README will say to run one or the other, and the worker logs a clear message on 409.
- **Webhook retries reach n8n more than once:** W3 (revise) and W4 (command) aren't naturally idempotent like a Gmail draft send. So `revise-draft` is called once from the Edit handler, not from a retried job, and an error is shown to you instead.
- **The manual check needs your bot:** I'll need `TELEGRAM_BOT_TOKEN` and `TELEGRAM_OWNER_CHAT_ID` in your `.env`. Without W2–W4 in n8n, the manual check covers the Telegram side, with the n8n calls mocked.
