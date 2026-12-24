# Decisions

One entry per notable decision: context, options, choice, why. Newest last.

## D1. Demo business timezone: Asia/Manila (2026-12-10)
- **Context:** schedules (07:00 briefing), "today" for limits and counts, staffed hours, booking slots and follow-up dates all depend on the business's local time.
- **Options:** Australia/Sydney (suggested in the plan); the owner's own timezone.
- **Choice:** `Asia/Manila`, stored on `businesses.timezone`. All timestamps are stored in UTC.
- **Why:** the owner chose it.

## D2. Container engine: Docker or Podman, auto-detected (2026-12-10)
- **Context:** the owner uses Podman on a Windows PC and Docker on a MacBook.
- **Options:** Docker only; separate compose files per engine; one standard compose file plus a launcher script.
- **Choice:** one `docker-compose.yml` with only basic features. `scripts/compose.mjs` runs `docker compose` or `podman-compose`, using `CONTAINER_ENGINE` if set and auto-detecting otherwise.
- **Why:** one file to maintain, and it works on both machines with no edits.

## D3. Supabase CLI as a pinned dev dependency (2026-12-10)
- **Options:** a global install per machine (Scoop or Homebrew); the `supabase` npm package as a dev dependency.
- **Choice:** dev dependency, run as `pnpm supabase …`.
- **Why:** the same version on every machine and nothing extra to install. It works on Podman through Podman's Docker-compatible pipe.

## D4. Default branch `main` (2026-12-10)
- **Context:** the plan says "PR into `main`"; the repo started on `master` with no remote.
- **Choice:** renamed `master` to `main`. The owner creates the GitHub repo and adds it as `origin`.

## D5. Owner login from env vars (2026-12-10)
- **Options:** hard-coded demo credentials in the seed; `OWNER_EMAIL` and `OWNER_PASSWORD` env vars.
- **Choice:** env vars, validated by a separate seed schema in `src/env.ts` so the app doesn't require them at runtime. The example address uses the reserved `.test` TLD.
- **Why:** keeps the password out of Git.

## D6. `env.ts` validates only the variables in use (2026-12-10)
- **Options:** validate the whole BUILD_PLAN §11 list now; add each phase's variables when that phase starts.
- **Choice:** per phase. Each phase adds its variables to `.env.example` and `src/env.ts` in the same commit.
- **Why:** placeholder GHL, Stripe and Telegram values passing validation would hide real misconfiguration.

## D7. Drizzle owns migrations (2026-12-10)
- **Context:** drizzle-kit and the Supabase CLI each have their own migration runner and tracking table.
- **Choice:** `pnpm db:generate` and `pnpm db:migrate` use drizzle-kit, and the SQL lives in `drizzle/`. The Supabase CLI only starts and stops the stack; Supabase still manages its own `auth` schema.
- **Why:** one runner and one source of truth for the schema (`src/lib/db/schema.ts`).

## D8. Row-level security on every table, no policies (2026-12-10)
- **Context:** Supabase exposes the `public` schema through its Data API to anyone holding the anon key.
- **Choice:** every Drizzle table calls `.enableRLS()` and has no policies. The app connects as `postgres` (which bypasses RLS) through `DATABASE_URL`.
- **Why:** closes the Data API by default. Verified: a REST request with the anon key returns `[]`.

## D9. Auth gate in `src/proxy.ts`; session reads behind `<Suspense>` (2026-12-10)
- **Context:** Next.js 16 renamed `middleware.ts` to `proxy.ts` and enables Cache Components, so reading cookies outside a `<Suspense>` boundary is a build error.
- **Choice:** `proxy.ts` refreshes the Supabase session (`getClaims()`) and redirects signed-out users to `/login`. Dashboard pages stay static; only the sidebar's user menu reads the session, behind `<Suspense>`.
- **Why:** this follows the bundled Next.js guide "Authentication with Cache Components", and pages keep a fast static shell.

## D10. Fictional contact details use reserved names (2026-12-10)
- **Choice:** Voltline Fitness uses the domain `voltlinefitness.test`. Phone numbers in later seed documents will come from a documented reserved range if one exists for the Philippines (not verified yet), otherwise an obviously invalid number. No real addresses.
- **Why:** BUILD_PLAN §2.1 requires obviously fictional details.

## D11. Separate test database, real Postgres in CI (2026-12-11)
- **Context:** the duplicate-email criterion depends on a unique constraint, so it needs real Postgres.
- **Options:** a `frontwise_test` database locally plus a pgvector service container in CI; integration tests locally only.
- **Choice:** the first. A Vitest global setup creates and migrates `frontwise_test`; `resetDb()` refuses any database whose name doesn't end in `_test`. CI runs `pgvector/pgvector:pg17` on port 54322.
- **Why:** CI proves the acceptance criteria, and dev data is never touched.

## D12. `refund` is its own email category (2026-12-11)
- **Choice:** the `email_category` enum adds `refund` to the BUILD_PLAN §1 list.
- **Why:** §8 rule 7 and the Phase 5 evals treat refund requests separately; a category makes rule 7 a plain check.

## D13. Status and kind columns are Postgres enums (2026-12-11)
- **Options:** Postgres enums; text columns checked only by zod.
- **Choice:** enums (`pgEnum`). Adding a value later is a one-line migration.
- **Why:** the database rejects bad values even from scripts that skip the app.

## D14. A paused assistant still records new emails (2026-12-11)
- **Context:** `POST /api/internal/emails` must stop n8n with `423` while paused.
- **Choice:** the email is saved first (idempotently), then the route returns `423 { paused: true, emailId }`.
- **Why:** nothing received during a pause is lost, and a duplicate check still works after resuming. `/notify` and `/alerts` are never paused: the owner must still hear about failures.

## D15. Next.js only sends pg-boss jobs; the worker runs them (2026-12-11)
- **Choice:** `src/lib/queue.ts` starts pg-boss with `supervise: false` and `schedule: false` and a pool of 2 connections. Queues are created with the retry policy (5 tries, exponential backoff). Jobs are processed by the worker from Phase 4.
- **Why:** no background maintenance inside the web server, and jobs sent now wait safely in Postgres.

## D16. n8n client is mocked until `N8N_BASE_URL` is set (2026-12-11)
- **Choice:** without `N8N_BASE_URL`, `callWebhook()` logs and returns `{ mocked: true }`. Retry then records a `skipped` run with `{ retryOf, note: "mock: n8n not configured" }`.
- **Why:** the Retry button works and is testable before n8n exists (Phase 3).

## D17. Retry only for failed runs; every server action checks the owner (2026-12-11)
- **Choice:** the button shows only on `failed` runs, and the action refuses anything else. Every server action calls `requireOwner()` itself.
- **Why:** server actions are public POST endpoints; the proxy redirect alone doesn't protect them.

## D18. pgvector lives in the `extensions` schema (2026-12-11)
- **Choice:** a custom migration creates `vector` in `extensions`, Supabase's convention; connections use `search_path "public, extensions"`.
- **Why:** keeps extension objects out of `public`, which the Data API exposes.

## D19. Fallback model from another provider: `google/gemini-3.7-flash` (2026-12-11)
- **Context:** BUILD_PLAN asks for one fallback model per job, used when the primary errors.
- **Options:** `x-ai/grok-4.7` (same provider); a model from another provider.
- **Choice:** `google/gemini-3.7-flash` for every Grok job, editable per job in Settings. Its price ($0.75 / $3.75 per 1M tokens) and its tool and structured-output support were checked in OpenRouter's model list on 2026-12-11.
- **Why:** an xAI outage doesn't stop the assistant. It's also neither xAI nor Anthropic, so a fallback draft still gets a safety review from a different provider when Phase 3 picks a Claude model for that.

## D20. Ollama in Compose; uploads in a gitignored `storage/` folder (2026-12-11)
- **Choice:** the `ollama` service (pinned `ollama/ollama:0.40.22`, CPU) publishes port 11434 so `pnpm dev` on the host can use it, and pulls `nomic-embed-text` into a volume on first start. Uploaded files are kept in `storage/documents/<business id>/<document id>.<ext>`.
- **Why:** the same setup works on Podman (Windows) and Docker (MacBook). Frontwise is never deployed, so a local folder is enough, and Phase 9's `demo:reset` can wipe it.

## D21. Outdated documents rank lower instead of disappearing (2026-12-11)
- **Context:** the seed has an outdated cancellation policy that conflicts with the current one, and both match the same questions.
- **Options:** a `superseded` flag that halves a chunk's fused score; hiding superseded documents; a recency boost only.
- **Choice:** `documents.superseded` and `documents.effective_date`. Search keeps superseded chunks at half their score, and every result carries both fields, so the agent sees the conflict and the prompt tells it to trust the current one.
- **Why:** predictable and testable, and the "messy data" stays visible in the demo.

## D22. Hybrid search details (2026-12-11)
- **Choice:** the top 20 by cosine distance (HNSW) and the top 20 by full-text rank, merged with reciprocal rank fusion (k = 60). Full-text terms are OR'd (`plainto_tsquery` with `&` turned into `|`), because a customer question rarely contains every word of the answer. The document title is embedded with each chunk. `nomic-embed-text` gets its `search_document:` and `search_query:` prefixes.
- **Why:** each method catches what the other misses (exact prices and names versus paraphrases), and RRF needs no score calibration.

## D23. Cheap Gemini reviewer; drafting fallback moves to Claude Haiku (2026-12-11)
- **Context:** the owner asked for cheaper Gemini models. BUILD_PLAN §8 needs the reviewer to come from a different provider than whichever model drafted, and the Phase 2 drafting fallback was Gemini.
- **Options:** a Gemini reviewer with a non-Google drafting fallback; all Gemini with a backup reviewer for Google drafts; another split.
- **Choice:** the safety review uses `google/gemini-3.1-flash-lite` ($0.25 / $1.50 per 1M tokens) with no fallback, and the drafting fallback becomes `anthropic/claude-haiku-5.5` ($0.10 / $0.50), cheaper than the old one. Prices were checked in OpenRouter's model list on 2026-12-11. The seed upgrades an existing `app_settings` row only where the value is missing or a retired default.
- **Why:** the reviewer can never share the drafter's provider. At runtime, check-draft also refuses a same-provider reviewer (`aiCall`'s `canUse`) and holds the draft, in case a setting changes later.

## D24. check-draft records the draft; the review runs only when every rule passes (2026-12-11)
- **Context:** in W1, the safety check comes before the Gmail draft exists, and the review is the only step that costs money.
- **Choice:** `/tools/check-draft` stores each checked draft as a new version (older ones become `superseded`) with its full result. `/drafts` only attaches the Gmail draft id afterwards. The model review is skipped (`review.verdict: "skipped"`) when any rule already failed. The review fails closed.
- **Why:** n8n can't send a draft whose check result it made up, every version and its reasons stay visible, and no money is spent on drafts that are held anyway.

## D25. One approve path, guarded against double decisions (2026-12-11)
- **Choice:** `approveDraft()` and `rejectDraft()` in `src/lib/inbox/approve.ts` serve the dashboard now and Telegram in Phase 4. Approve checks the pause switch and the daily send limit (today's `sent_messages` in the business timezone) before deciding. The decision is an `UPDATE … WHERE status = 'awaiting_approval'`, so a double click, or Telegram and the dashboard at once, decides only once. The paused 423 covers `check-draft`, `drafts` (after saving the Gmail id, like `/emails`), `approvals` and Approve. `sent`, `tasks`, `events` and `follow-ups` record what already happened, so they're never paused.
- **Why:** one place enforces the limits, and races can't send twice.

## D26. n8n runs in Compose behind a profile (2026-12-11)
- **Choice:** `n8nio/n8n:3.6.2` (pinned), port 5678, a persistent volume, timezone Asia/Manila, profile `n8n` (`pnpm n8n:up` / `pnpm n8n:down`).
- **Why:** `pnpm dev:up` stays light, and n8n starts only when the workflows are being built or demoed.

## D27. Approve sends through a worker job (`approval.decided`) (2026-12-13)
- **Context:** Approve called n8n W2 inside the click. If n8n was down, the approval stood but nothing retried the send.
- **Options:** queue the send for both the dashboard and Telegram; queue it for Telegram only; keep calling n8n directly.
- **Choice:** `approveDraft()` and `rejectDraft()` record the decision, then queue `approval.decided`. The worker calls `send-approved-draft` with pg-boss retries (5, exponential from 5 s), and only while the draft is still `approved`, so a retry after W2 recorded the send does nothing. The same job then queues a `decision_update`, so the Telegram message shows decisions made in the dashboard too. Approved by the owner (Phase 4 Q1).
- **Why:** a short n8n outage heals by itself, the click answers immediately, and there's one send path to maintain. Marking the run failed after the last retry is Phase 5.

## D28. Edit instructions come as a reply to the bot's question (force reply) (2026-12-13)
- **Context:** after Edit, the bot needs to know which draft the owner's next message belongs to.
- **Options:** a force-reply question whose message id is stored on the approval; "the next message is the instructions", stored per chat.
- **Choice:** force reply. `approvals.edit_prompt_message_id` stores the question's id; a reply to it becomes the instructions, and any other text goes to `assistant-command`. While n8n W3 revises, the old draft stays `awaiting_approval` (the dashboard can still approve it); W3's new version supersedes it. `revise-draft` is called once from the bot, not from a retried job, because W3 isn't idempotent. While n8n isn't configured, Edit is refused and nothing changes (no revision could come back), and Approve says the send is mocked. Approved by the owner (Phase 4 Q2).
- **Why:** it survives a worker restart, stays unambiguous with several drafts open, and a command can't be mistaken for instructions.

## D29. The Telegram variables are optional (2026-12-13)
- **Choice:** `TELEGRAM_BOT_TOKEN` and `TELEGRAM_OWNER_CHAT_ID` are optional in `src/env.ts`, but must be set together, and their shape is checked. Without them the worker logs a warning, doesn't start the bot, and doesn't consume `telegram.send` or `alerts.notify`; those jobs wait. `approval.decided` still runs.
- **Why:** `pnpm build`, CI and the Next.js app don't need a bot, and a fresh clone's `worker` container doesn't crash-loop. Nothing is dropped or reported as sent.

## D30. Telegram messages: HTML for approvals, plain text for n8n text; handled-once everywhere (2026-12-13)
- **Choice:** approval messages use HTML parse mode, with every piece of email content escaped and the draft cut so the whole message fits in 4096 characters. `/notify` text and assistant replies go out as plain text. Retries can't double-send: an approval message is skipped once `telegram_message_id` is set, and an alert once `delivered_at` is set. Each `update_id` is stored in `telegram_updates`. Polling uses grammY's built-in `bot.start()`; `@grammyjs/runner` and `@grammyjs/auto-retry` aren't needed for one owner.
- **Why:** email text and model output can't be trusted to be valid markup; MarkdownV2's escaping breaks on ordinary email text. The rest keeps the bot simple and safe to retry.

## D31. n8n's model calls go through a Next.js AI proxy (2026-12-14)
- **Context:** the inbox agent runs in n8n, where most AI spend happens. Without help, the spending cap, the pause switch and per-call cost tracking wouldn't cover it (BUILD_PLAN §13 question 3).
- **Options:** an OpenAI-compatible proxy in Next.js that n8n's model node points at; n8n calls OpenRouter directly and reports tokens itself through `/runs`.
- **Choice:** the proxy, `POST /api/llm/v1/chat/completions`, reached through n8n's **Custom Endpoint Chat Model** node (n8n 3.4.0 or later). Its credential sends `x-internal-secret` with "API Key in Header". `x-frontwise-job` selects the model from Settings; only `model` in the body is rewritten. `x-frontwise-model` overrides the model for evals, and then there is no fallback, so a score never mixes two models. `x-n8n-execution-id` becomes `runs.external_id`. Paused: 423 for jobs that lead to sending. Spending cap: 402 (not 429, which n8n would retry). Streams pass through byte for byte while usage is read from the final chunk. Approved by the owner (2026-12-13, Phase 5 Q2).
- **Why:** one guarded gate for every model call, exact cost from OpenRouter, and model choice stays a Settings value. The n8n docs don't document a base URL for the OpenAI or OpenRouter credentials, but the Custom Endpoint node exists for exactly this. If it ever fails, pointing the credential at OpenRouter directly still works, but cost tracking stops while it does.

## D32. Inbox evals run through the real W1, scored by plain matching (2026-12-14)
- **Context:** BUILD_PLAN Phase 5 asks for category accuracy, facts that must and must not appear, and the expected safety verdict, compared across models.
- **Options:** run the agent inside Next.js (scores a copy of the agent); send each case through W1's `inbox-process` webhook in test mode; score with a model as judge.
- **Choice:** W1 in test mode, approved as Phase 5 Q1 A. The model under test goes in `x-frontwise-model` (no fallback, D31). Scoring is plain text matching after normalising case, spaces, thousands separators, ":00" and "a.m.", with a list meaning "any of these wordings". The safety verdict is check-draft's. Eval emails get the message id `eval-<evalRunId>-<caseId>`, which keeps their drafts off the Approvals page and out of the owner's counts; their spend still counts against the cap because it's real. The default comparison is `x-ai/grok-4.3` against `x-ai/grok-4.7`.
- **Why:** it measures the agent the owner actually runs. Plain matching is free, repeatable and explainable in the summary; a judge model would add cost and its own errors. Its limit: a correct answer in unexpected words fails, so cases list alternative wordings, and failures are worth reading before blaming the model.

## D33. A send blocked by the pause switch or the limit fails and waits for a manual retry (2026-12-15)
- **Context:** the pause switch and the daily send limit were checked when approving, but the `approval.decided` job that asks W2 to send didn't recheck them, and quick approvals could overshoot the limit because only sent replies were counted.
- **Options:** recheck in the job and fail it; recheck and put the draft back to awaiting approval; recheck and keep retrying until allowed.
- **Choice:** approving counts drafts approved but not yet sent; the job rechecks both right before sending and throws with a plain reason. pg-boss retries it (a short pause clears itself), then it becomes a failed run with an alert, and the owner retries it from the Runs page.
- **Why:** nothing goes out while paused or over the limit, nothing is sent later without the owner noticing, and it reuses the failure path the worker already has. The cost is a manual Retry after resuming.


## D34. Trial slots live in the business settings; a chat booking is a calendar event (2026-12-19)
- **Context:** the front desk books trial classes before Phase 7 moves booking to GHL, and the timetable is a markdown document the agent can't book against.
- **Options:** slots in the business settings with bookings in `calendar_events`; a separate `bookings` table; slots parsed from the timetable document.
- **Choice:** settings (`trialSlots`: weekday, local time, duration, capacity; Saturdays 8am and 10am, 8 places), approved as Phase 6 Q1 A. A booking is a `calendar_events` row with `conversation_id`, `attendee_name` and `attendee_email`, unique per conversation and slot, so booking the same slot twice is one booking. `bookTrial()` locks the business row, counts places and inserts in one transaction, and only accepts a slot that is really upcoming. Places are counted per conversation source, so eval bookings never take real places, and the eval runner deletes its bookings after scoring each case.
- **Why:** no new table that Phase 7 would mostly replace, and `freeSlots()`/`bookTrial()` are the only two functions Phase 7 swaps for GHL calls. The cost is that the settings must match the timetable document; the seed keeps them in step.

## D35. Pause takes the public chat offline; a stream falls back only before its first chunk (2026-12-19)
- **Context:** BUILD_PLAN §6 says pause stops anything that leads to sending, and a chat reply reaches a visitor straight away, with no approval step.
- **Options:** the chat goes offline; it answers but refuses actions; pause leaves the chat alone.
- **Choice:** offline, approved as Phase 6 Q2 A. While paused, the page shows "Our chat is offline right now" with the business's contact email, and `POST /api/chat` answers 423 without creating a conversation or calling a model. The spending cap shows the same notice with 503 (the visitor's question is saved first, so the owner can see it). `aiStream()` treats every front desk call as leading to sending. Its fallback model takes over only when the primary's request fails before streaming starts, because after that the visitor has already seen part of the reply; `maxRetries` is 0, so a failed stream is never billed twice.
- **Why:** "paused means the AI says nothing to customers" stays true everywhere, it's one rule to test and to show in the recording, and resuming needs nothing replayed.

## D36. Chat replies are checked after they're shown, by the inbox rules that apply (2026-12-19)
- **Context:** inbox drafts pass seven rules and a model review before the owner approves them. A streamed reply can't be checked before the visitor sees it unless streaming goes.
- **Options:** prompt rules and evals only; check each finished reply afterwards; buffer and check before showing.
- **Choice:** afterwards, approved as Phase 6 Q3 B. Each finished reply runs the grounded-facts, links and banned-phrase rules (the same functions as inbox drafts). A fact counts as grounded if it's in a cited chunk, in another tool's answer (times from `get_free_slots` or `book_appointment`), or in what the visitor wrote. The result is stored on the message, a failure is flagged on the Conversations pages, and the front desk evals fail any case with a flagged reply. Recipient, attachments, shape and category don't apply to a chat, and there is no model review, which would double the cost of every reply.
- **Why:** every reply is checked, visible and measured, and streaming stays. It doesn't stop a bad reply; the prompt, the tools' own checks and the evals carry that.

## D37. Citations are refs from the same reply; unanswered questions get their own tool (2026-12-19)
- **Context:** the chat must cite its documents while streaming, and record questions the documents don't answer whether or not the visitor wants a handoff.
- **Options for citations:** ask for structured output (no streaming); the model writes chunk ids (long and easy to invent); short refs per reply. **For unanswered questions:** an optional field on `handoff_to_human` (the plan's first idea); detecting a fixed sentence on the server; a sixth tool.
- **Choice:** `search_knowledge` labels each result `S1`, `S2`… and the model writes `[S1]` after a fact. The server keeps only refs returned in that same reply and maps them to chunk, document and quote; the browser turns them into footnotes. History sent back to the model has the markers stripped. Unanswered questions use a sixth tool, `record_unanswered_question`, because folding it into `handoff_to_human` would send the owner a Telegram notice for every question the visitor never asked to pass on.
- **Why:** a made-up citation can't survive, the stream stays plain text, and recording a question doesn't depend on a handoff (BUILD_PLAN Phase 6: "say so, offer a handoff, and record it").

## D38. A fact from a booking tool needs no citation (2026-12-19)
- **Context:** asked "When are trial classes?", the front desk can answer from the documents (with a citation) or from `get_free_slots` (real dates and places left, no document to cite). The first smoke eval failed Grok 4.3 for using the slot list.
- **Options:** accept a tool's answer as grounded without a citation; require a document search and citation for every timetable fact.
- **Choice:** accept it, approved by the owner. Times from `get_free_slots` or `book_appointment` count as grounded (D36 already checks them against the tool's answer) and need no citation; facts from documents still do. The `trial-times` eval case accepts either tool and no longer requires a citation.
- **Why:** the slot list is the more accurate answer to "when can I come", with real dates and places left. The cost: a timetable answer may show no source to the visitor.

## D39. The safety reviewer moves to Mistral (2026-12-24)
- **Context:** OpenRouter started refusing `google/gemini-3.1-flash-lite` (D23) with 403 "This model is not available in your region", so every draft was held. From the owner's connection in the Philippines, Google, OpenAI and Anthropic models were all refused that day; xAI and Mistral worked. The cause wasn't confirmed; the traffic reached OpenRouter through Hong Kong.
- **Options:** wait for it to clear; `mistralai/mistral-5-flash`, `mistral-small-2603` or `mistral-large-2512` as the reviewer.
- **Choice:** `mistralai/mistral-5-flash` ($0.084 / $0.24 per 1M tokens), approved by the owner. With the real review prompt on one good and four bad drafts, three times each, it was right 15 of 15 times (large 13, small 12; both rejected good drafts, and all three caught every bad one). Gemini joins the retired defaults, so the seed upgrades existing settings that still use it.
- **Why:** it works from where the project runs, costs less than Gemini, and is never the drafter's provider (xAI, or Anthropic as the fallback). Known gap: the drafting fallback, `anthropic/claude-haiku-5.5`, was refused too, so an xAI outage would currently stop drafting. A Mistral fallback wouldn't help, because its drafts couldn't be reviewed by Mistral.
- **Result:** the full inbox eval passed 27/30 (28/30 with Gemini on 2026-12-14), and all 24 reviews ran. The new failure, `booking-trial`, is a fair catch: the draft said "We'll get you booked in" without knowing whether there was space, and Mistral flagged that promise in 8 of 8 repeat reviews. The case's expected verdict is unchanged; the drafting prompt is what needs work.

## D40. W1 takes one live email per run (2026-12-24)
- **Context:** the Gmail Trigger can return up to 50 emails in one execution, but W1 was built and tested for one.
- **Options:** loop over the emails inside W1; start a sub-workflow per email; set the trigger's Max Emails per Poll to 1.
- **Choice:** Max Emails per Poll 1. The trigger keeps the rest in its own queue and hands over one per minute.
- **Why:** one email that fails can't stop the others, each email gets its own run and alert, and it needs no extra nodes. The cost is speed: ten emails arriving together take ten minutes, which is fine for this demo.

## D41. W2 answers only after Gmail has sent the reply (2026-12-24)
- **Context:** the worker calls W2 and retries on any error or after 15 s without an answer. W2 can answer before the send, after the send, or after recording it in `/sent`.
- **Options:** answer first, which is fastest, but a failed send would never be retried; answer after `/sent`, but a failure there would make the worker send again.
- **Choice:** answer right after Gmail's send, then record it. A refused send answers 502; a pause or a reached limit answers 423.
- **Why:** the worker retries exactly the sends that didn't happen. If `/sent` fails, W7 alerts the owner: the reply did go out, but the dashboard still shows it as approved. Sending twice isn't possible either way, because Gmail deletes a draft once it's sent.

## D42. The Edit request carries the email and the draft (2026-12-24)
- **Context:** `revise-draft` sent W3 two ids and the instructions, but W3 needs the email and the current draft, and no endpoint returns them.
- **Options:** put both in the webhook payload; add `GET /api/internal/drafts/:id` for W3 to call.
- **Choice:** the payload, approved by the owner.
- **Why:** it's one small change and one step fewer in W3, and nothing else needs the lookup. The payload is a snapshot of the draft the owner asked to change.
