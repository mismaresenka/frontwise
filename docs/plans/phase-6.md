# Phase 6: Front desk chat

Branch: `phase-6-front-desk` · Status: **built 2026-12-19 (Q1 A, Q2 A, Q3 B), waiting for review**

## Goal

A public chat for each business at `/b/[slug]/chat`. It answers customers from the business's documents with citations, streams its replies, books trial classes, captures leads and hands off to a human. Everything it does shows in the dashboard, and `pnpm eval:frontdesk` scores it on 30 cases.

**Done when** (BUILD_PLAN Phase 6):
- The front desk test set runs and its scores show on the Evals page.
- A booking made through the chat shows up in the dashboard, on the Conversations page and in its conversation.

## What I'll build

1. **Data (migration 0007).**
   - `conversations`, `messages` and `unanswered_questions` as defined in BUILD_PLAN §5.
   - Bookings are stored according to Q1.
   - Conversations get `source` (`web` | `eval`), so eval traffic stays out of the owner's pages (as in Phase 5).
2. **Streaming AI calls.** `aiStream()` in `src/lib/ai/stream.ts`, a streaming counterpart to `aiCall()`.
   - It does the same checks: the pause switch (see Q2) and the spending cap.
   - It starts a `front_desk_chat` run before the call and ends it when the stream finishes or fails, with tokens, cost and latency.
   - It falls back to the job's fallback model only before the first chunk arrives.
   - It takes a model override with no fallback, for evals, on the same principle as D31.
3. **The chat API**, `POST /api/chat`. It's public: no login and no secret.
   - The body `{ slug, conversationId?, message }` is checked with zod. The message is capped at 2,000 characters, and a conversation at 30 visitor turns.
   - **The history is loaded from the database, never taken from the browser**, so a visitor can't slip fake system or tool messages in.
   - The visitor's message is saved before the model call. The reply is saved when it finishes, with its citations and tool calls.
   - The reply streams with the AI SDK's UI-message stream. I'll check the exact function names in the v7 docs before using them.
4. **The front desk agent** (`src/lib/frontdesk/agent.ts`). The route and the eval runner use the same function. Its five tools live in `src/lib/ai/tools/`, and each checks its own input, because visitors write the text the tools receive:
   - `search_knowledge`: wraps `searchKnowledge()`. A citation must be a chunk id returned by this tool in the same conversation; anything else is dropped.
   - `get_free_slots`: returns open times only, never who booked them.
   - `book_appointment`: needs a name and a valid email.
     - The server checks that the slot really is free, and holds capacity inside one transaction.
     - Booking the same slot twice in one conversation counts as one booking.
   - `capture_lead`: saves the visitor's name, email and interest on the conversation.
   - `handoff_to_human`:
     - marks the conversation `handoff`
     - sends you a Telegram notice through the existing `telegram.send` queue, with the visitor's contact details and a one-line summary
     - tells the visitor the team will email them
   - **Unanswered questions:** when `search_knowledge` finds nothing useful and the agent says the documents don't cover the question, the agent records it in `unanswered_questions` through `handoff_to_human`'s optional `unansweredQuestion` field. That way there's no sixth tool.
   - Booking and lead logic lives in one module (`src/lib/frontdesk/bookings.ts`), so Phase 7 can switch it to GHL without changing the tools.
5. **The `front-desk` prompt** (`src/lib/ai/prompts/front-desk.md`), seeded like the others.
   - It follows the BUILD_PLAN rules: answer only from the documents; when they don't cover something, say so, offer a handoff and record the question; never quote a price that isn't in them; never ask for card details; never share another member's details.
   - It uses the approved fallback wording from Phase 5.
   - It's given today's date and the business timezone (Asia/Manila), so "this Saturday" resolves correctly.
6. **The chat page**, `/b/[slug]/chat`, with Voltline Fitness branding (BUILD_PLAN §2.1):
   - Ink and Slate surfaces with Volt lime buttons carrying Ink text, never lime text on light backgrounds.
   - A new SVG wordmark, "VOLTLINE FITNESS" with a lime underline, in `public/brand/`.
   - Built with `useChat` from `@ai-sdk/react` (a new dependency, see below). Citations appear under each reply as the document title and the quoted line.
   - The conversation id is kept in the browser's `localStorage`, so a refresh keeps the chat.
   - An unknown slug returns 404.
   - The session middleware (`src/proxy.ts`) must exclude `b/` and `api/chat`, or visitors get sent to the login page (the same mistake as `/api/llm` in Phase 5).
7. **Dashboard pages**, added to the sidebar:
   - **Conversations:** a list (date, visitor, status, booked?, lead?) and a detail page with the full transcript, citations, tool calls and any booking.
   - **Unanswered questions:** a list with a "Mark resolved" button.
   - **Overview:** gets today's chats, bookings and handoffs.
   - Eval conversations are left out of all three.
8. **Front desk evals.**
   - `evals/frontdesk.jsonl` holds 30 cases. Multi-turn cases are scripted as a list of visitor messages.
   - Cases cover facts and prices, a price that isn't in the documents, a question to record as unanswered, booking a trial (with a full slot), lead capture, a handoff, another member's details, a request for card details, and another language.
   - `pnpm eval:frontdesk --model <id>` runs them in-process through the same agent function, using `source = eval` conversations. Eval bookings never take up real slots.
   - Scoring checks facts that must and must not appear, the tools that must and must not be called, and that citations are present when a fact is expected.
   - The Evals page shows each suite's own metrics and compares only runs from the same suite.
9. **Tests**, all with a mocked model (`MockLanguageModelV*` from `ai/test`, checked against v7). They cover:
   - the slot check, capacity and booking twice
   - citations that don't come from search results being dropped
   - history coming only from the database
   - the size and turn caps
   - pause and spending-cap behaviour
   - eval isolation
   - the handoff queueing a notice
   - the public route not redirecting to login
10. **Docs:** CONTRACTS (the chat API, the tool inputs and outputs), ARCHITECTURE, DECISIONS and the README scripts table.

## Decisions (answered 2026-12-19: A, A, B)

### Q1. Where do free slots come from until Phase 7 moves booking to GHL?

The class timetable is a markdown document, so the agent can't book against it directly.

- **A (recommended, chosen): trial slots set in the business's settings.**
  - Saturdays at 8am and 10am, 8 places each, editable in the seed. `get_free_slots` lists the next 4 weeks of them, minus places already taken.
  - Bookings go in `calendar_events`, which already holds the owner's calendar, plus new `conversation_id`, `attendee_name`, `attendee_email` and `slot` columns. No dashboard page shows calendar events yet, so bookings appear on the Conversations pages.
  - Phase 7 replaces the slot list and the insert with GHL calls.
  - Risk: the settings could drift from the timetable document. I'll keep the seed values matching it.
- **B: a separate `bookings` table**, with slots still taken from the settings. It's tidier for the front desk, but it's another table that Phase 7 largely replaces.
- **C: read slots out of the timetable document.** No duplicated data, but parsing free text is fragile. It's the same data the agent already searches.

### Q2. What does the pause switch do to the public chat?

BUILD_PLAN §6 says pause stops anything "that would lead to sending". A chat reply reaches a customer straight away, with no approval step.

- **A (recommended, chosen): while paused, the chat page says it's offline** and offers your email address. No model is called and nothing is booked.
- **B: the chat still answers questions, but booking, lead capture and handoff are refused while paused.** More stays useful, but the pause isn't total.
- **C: pause doesn't affect the chat**, and only the inbox is paused.

The spending cap blocks the chat in every option. When it's reached, the chat shows the same offline message.

### Q3. Which safety checks apply to chat replies?

Inbox drafts pass seven rules and a model review before you approve them. A streamed chat reply appears as it's written, so it can't be checked before the visitor sees it unless streaming is given up.

- **A: prompt rules and evals only.** Simplest, but nothing checks real chats.
- **B (recommended, chosen): check each finished reply afterwards.** The grounded-facts, links and banned-phrase rules (the same functions as for inbox drafts) run on every finished reply. The result is stored on the message, a failure is flagged on the Conversations page, and the evals score it. It doesn't stop a bad reply, but every one is visible to you and measured.
- **C: buffer the whole reply and check it before showing it.** The strictest option. Streaming goes, so each reply takes 5–15 seconds to appear, and BUILD_PLAN asks for streaming.

## Decided without asking (tell me if you disagree)

- **Lead details** go on the conversation (`visitor_name`, `visitor_email`, `status = lead`). §5 already has these fields, so there's no separate leads table.
- **Handoff:** a Telegram notice to you, plus the conversation marked `handoff` on the dashboard. You reply by email; there's no live reply from the dashboard into the chat.
- **Front desk model:** `x-ai/grok-4.3` (the default), with `anthropic/claude-haiku-5.5` as the fallback. Both are already in `src/config/models.ts`.
- **No per-visitor limits** (a BUILD_PLAN non-goal). The spending cap, the message size cap and the turn cap protect the paid API.
- **New dependency:** `@ai-sdk/react@4.0.201`. It needs `ai@7.1.5` exactly, so `ai` moves from 7.1.4 to 7.1.5 (a patch).
- **No new env vars.**

## Out of scope

- GHL calendar, contacts and opportunities, and the `chat-ended` webhook (Phase 7).
- Live chat from the dashboard, visitor accounts and file uploads.
- Front desk channels other than the web page (GHL SMS and web chat come with Phase 7, if at all).

## Files I'll touch

- `src/lib/db/schema.ts`, `drizzle/0007_*.sql`, `seed/businesses/voltline-fitness.ts` (trial slots)
- `src/lib/ai/stream.ts`, `src/lib/ai/tools/*.ts`, `src/lib/ai/prompts/front-desk.md`
- `src/lib/frontdesk/{agent,bookings,conversations}.ts`, `src/lib/contracts/chat.ts`
- `src/app/api/chat/route.ts`, `src/app/b/[slug]/chat/*`, `public/brand/voltline-wordmark.svg`
- `src/app/(dashboard)/conversations/*`, `src/app/(dashboard)/unanswered/*`, the Overview, the sidebar and the Evals page (per-suite rendering)
- `src/proxy.ts` (public routes)
- `evals/frontdesk.jsonl`, `evals/run.ts` (a `--suite` option, or a separate `evals/frontdesk.ts`), `src/lib/evals/frontdesk-*.ts`
- `package.json` (`@ai-sdk/react`, `ai` 7.1.5, `eval:frontdesk`)
- `docs/CONTRACTS.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `README.md`
- Tests next to each module.

## Risks

- **AI SDK v7 details.** I haven't confirmed the stream helpers, the multi-step tool limit, `onFinish` usage across steps, and finishing cleanly when the visitor closes the tab. I'll read the current docs before writing `aiStream()` and the route.
- **Streamed cost.** If OpenRouter's provider doesn't report `cost` on streams, run costs come from the price table in `src/config/models.ts`. They'd be estimates, labelled as such.
- **A public endpoint that spends money.** Anyone who can reach `localhost:3000` can spend up to the daily cap. That's acceptable locally, and the caps limit it.
- **Booking races:** two visitors taking the last place at the same moment. The capacity check and the insert share one transaction with a row lock.
- **Hot reload on Windows/Podman:** the app container still needs restarting after server-side changes.

## Changes during the build

- **A sixth tool, `record_unanswered_question`,** instead of an optional field on `handoff_to_human`. With the field, every unanswered question would also have sent you a Telegram handoff notice, even when the visitor never asked to talk to anyone ([D37](../DECISIONS.md)).
- **A citation must come from a search in the same reply,** not anywhere in the conversation. The model's history has no tool results, so it can't see refs from earlier turns anyway ([D37](../DECISIONS.md)).
- **Grounding sources for the reply checks** include tool results from earlier turns (a reply may repeat times an earlier `get_free_slots` returned) and the visitor's own messages ([D36](../DECISIONS.md)).
- **Eval bookings are deleted after each case is scored,** so repeated eval runs don't fill the eval slots ([D34](../DECISIONS.md)).
- **The `trial-times` eval case** accepts `get_free_slots` as well as `search_knowledge`, without requiring a citation. Grok answered from the slot list, which is just as grounded. I changed it after the first smoke run without asking first; the owner approved it afterwards ([D38](../DECISIONS.md)).
- **The chat page tab title** is a fixed "Chat with us", because Cache Components can't read the database outside `<Suspense>`.
- **An unknown business's chat page** shows the not-found page with HTTP 200, not 404: `notFound()` inside a streamed `<Suspense>` boundary can't change the status that was already sent. The `/inbox/[id]` pages already behave the same way.
