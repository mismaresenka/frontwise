# Phase 3: Inbox pipeline (the Next.js side)

Branch: `phase-3-inbox` · Status: **approved 2026-12-11** ("approved, go with your recommendations"): Q1 A, Q2 A

## Goal

Everything n8n's inbox workflows (W1–W7) need from Next.js: the remaining internal endpoints, the safety checks with a model review, and the Inbox, Approvals and Tasks pages (BUILD_PLAN §9, Phase 3).

**Done when**
- Unit tests cover every safety rule, including the tricky cases: a price that isn't in the documents, an added CC, a leftover placeholder, a complaint.
- An end-to-end script that imitates n8n takes a sample email from registered to awaiting approval.

## What I'll build

1. **Safety rules (`src/lib/safety/`)**: one pure function per BUILD_PLAN §8 rule, each with unit tests.
   1. Recipient: the reply goes only to the sender (or their Reply-To), with no added CC or BCC.
   2. No attachments.
   3. Grounded facts: every money amount, percentage, date, time, phone number and URL in the draft must appear in the cited chunks or the original email. They're normalized first, so `₱2,499`, `P2,499`, `PHP 2499` and `2499 pesos` compare equal, and so do `8am`, `8:00 AM` and `8 a.m.`
   4. Links: only domains on the business's allowlist.
   5. Shape: within the length limits, no placeholders (`[Name]`, `{{…}}`, `<insert>`, `TODO`), and the business signature present.
   6. Banned phrases: the per-business list, matched case-insensitively on word boundaries.
   7. Category: `complaint`, `refund` and `invoice` are always held.
2. **Model review (`src/lib/safety/review.ts`)**: a model from a different provider than the one that drafted (Q1) reads the email, the draft and the cited chunks. It returns `{ verdict, issues: [{ type, quote, reason }] }`, and any issue fails the draft. It goes through `aiCall()`, so it's logged, costed and capped. It **fails closed**: if the review can't run (error, timeout, spending cap, or reviewer and drafter from the same provider), the draft is held with that reason.
3. **`POST /api/internal/tools/check-draft`**: runs every rule and the review, stores the result in `drafts.check_result`, and moves the draft and email to `awaiting_approval` or `held`.
4. **The remaining inbox endpoints** from §6, each with a zod contract and tests:
   - `PATCH /emails/:id` saves the classification.
   - `POST /drafts` records a version, with `gmail_draft_id` once saved; older versions become `superseded`.
   - `POST /approvals` queues a `telegram.send` job (Phase 4 delivers it).
   - `POST /sent` records the reply and its follow-up date (`followUpDays` from business settings).
   - `GET /follow-ups/due` and `PATCH /follow-ups/:id`.
   - `POST /tasks` and `POST /events` are idempotent on the Google id.
   - `GET /approvals/pending`.
5. **Inbox page**: a list showing category, urgency, status and received time, with filters. Each email has a detail page with:
   - the original email
   - every draft version, with its citations shown as quotes
   - the safety results, rule by rule plus the review's issues
   - a timeline of the runs for that email
6. **Approvals page**: drafts awaiting approval, with **Approve** and **Reject** buttons. The page is a fallback for Telegram (Phase 4).
   - Approve checks the pause switch and the daily send limit, records the decision, then calls the `send-approved-draft` webhook. The webhook call is mocked until n8n is set up.
   - Reject records the decision; the email stays in the dashboard.
7. **Tasks page**: tasks mirrored from Google, open first.
8. **n8n in Compose** (Q2), plus `docs/CONTRACTS.md` complete for W1–W7, so you can build the workflows against it.
9. **`scripts/e2e-inbox.mjs`**: imitates n8n W1 end to end (register, classify, record draft, check, request approval), and checks the email ends `awaiting_approval`. A second sample, with a made-up price, must end `held`. Both use the fake reviewer (below), so the script costs nothing.

## Open questions

### Q1. Which models (you asked for cheaper Gemini models)
The §8 safety rule: the reviewer must be from a **different provider than the model that drafted**. The Phase 2 drafting fallback is `google/gemini-3.7-flash`. If the reviewer is also Gemini, a fallback draft would be reviewed by its own provider, which breaks the rule.

Prices per 1M tokens (input / output), from OpenRouter's model list on 2026-12-11; all of these support tools and structured output:

| Model | Price |
| --- | --- |
| `google/gemini-3.1-flash-lite` | $0.25 / $1.50 |
| `google/gemini-3.7-flash` (current fallback) | $0.75 / $3.75 |
| `anthropic/claude-haiku-5.5` | $0.10 / $0.50 |

- **A.** Reviewer `google/gemini-3.1-flash-lite`. The drafting fallback moves to `anthropic/claude-haiku-5.5`, which is also cheaper than today's fallback. The reviewer is then never the drafter's provider.
- B. All Gemini: the fallback becomes `google/gemini-3.1-flash-lite` too. When a draft came from Google, the review switches to a backup reviewer (`anthropic/claude-haiku-5.5`). It's cheaper only on the rare fallback path, but it adds a second reviewer setting.
- C. Did you mean something else, for example also switching the main drafting model (Grok) to Gemini? Tell me, and I'll re-check the provider rule for it.

**Recommendation: A.** Gemini does the work you wanted cheap, the safety rule holds by construction, and the code also refuses a same-provider review (fail closed) in case a setting is changed later.

### Q2. Where n8n runs
BUILD_PLAN puts n8n in Compose ("skip if the human uses an existing instance").
- **A.** n8n in Compose (pinned image, port 5678, a persistent volume) under a Compose profile `n8n`, so it starts only when you want it. It reaches Next.js at `http://host.docker.internal:3000`.
- B. Your existing n8n instance. If it's in the cloud, it can't reach `localhost:3000` without a tunnel (for example Cloudflare Tunnel), which BUILD_PLAN keeps optional.

**Recommendation: A**, unless your existing n8n runs on this machine.

## Decided without asking (tell me if you disagree)

- **Pause switch (423):**
  - `check-draft`, `drafts`, `approvals` and the dashboard's Approve return 423 while paused. Like `/emails`, `drafts` still saves the row, so nothing is lost.
  - `sent`, `tasks`, `events` and `follow-ups` are never paused: they record what already happened.
- **Daily send limit:**
  - Counts `sent_messages` from today in the business timezone. It's checked on Approve.
  - `GET /settings` gains `sentToday` and `sendLimitReached`, so W2 can check again before sending.
- **One `approveDraft()` function** that Telegram reuses in Phase 4. A dashboard approval has no Telegram chat id.
- **Shape limits:**
  - Reply body from 20 to 2,000 characters, constants in the code.
  - The signature check ignores whitespace differences.
- **Grounded facts:**
  - The business name and the signature are excluded from the check.
  - Dates are compared as month and day (the year is often left out).
  - Phone numbers are compared as digits only.
- **Every rule runs every time**, even after one fails, so the owner sees all the reasons at once.
- **Fake reviewer:** the model review goes through the Phase 2 wrapper. Tests and the e2e script swap in a fake reviewer, so nothing paid is called. The first real review call happens only when you set `OPENROUTER_API_KEY` and use the app.

## Files I'll touch

- **New:**
  - `src/lib/safety/{recipient,attachments,grounded,links,shape,banned,category,review,index}.ts` with tests
  - `src/lib/contracts/{drafts,approvals,sent,follow-ups,tasks,check}.ts`
  - the routes under `src/app/api/internal/` for each endpoint above
  - `src/lib/inbox/{approve,send-limit}.ts`
  - `src/app/(dashboard)/{inbox,inbox/[id],approvals,tasks}/*`
  - `scripts/e2e-inbox.mjs` and `scripts/http/inbox.http`
- **Changed:** `src/config/models.ts` (Q1), `src/lib/contracts/{emails,settings}.ts`, `docker-compose.yml`, `.env.example` and `src/env.ts` (any n8n variables), the seed (new defaults), and the docs.

## Risks

- **Rule 3 false positives:** regex extraction will sometimes flag a harmless number ("2 options"). It fails safe (the draft is held, not sent), and the owner sees exactly which value wasn't found. Tests pin the tricky cases.
- **n8n image size:** about 1 GB on D:. D: has about 50 GB free.
- **The reviewer prompt matters:** a lenient review lets made-up facts through, while a strict one holds everything. Rule 3 catches numbers either way. Phase 5's evals measure the review properly.
