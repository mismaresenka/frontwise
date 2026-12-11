# Architecture

Frontwise has two sides that share one core (see BUILD_PLAN.md §1):

- **n8n** orchestrates: Gmail, Calendar and Tasks, the inbox AI agent, schedules and the error workflow.
- **Next.js** is the product: dashboard, database, knowledge base, safety checks, front desk chat, Stripe signup, and the worker (pg-boss jobs and the Telegram bot).

n8n calls Next.js tool endpoints under `/api/internal/*`; Next.js and the worker call n8n webhooks. Contracts live in [CONTRACTS.md](CONTRACTS.md).

## What exists after Phase 3

```
Browser ──► src/proxy.ts (refresh Supabase session, redirect signed-out users to /login)
              │
              ├─► (auth)/login        server action → Supabase Auth (email + password)
              └─► (dashboard)/*       Inbox (list, email detail), Approvals, Tasks, Knowledge, Runs and Settings work

n8n ──► /api/internal/*                secret header, zod, request id, consistent errors (src/lib/internal-api.ts)
          emails · emails/:id · tools/knowledge-search · tools/check-draft · drafts · approvals · approvals/pending
          sent · follow-ups/due · follow-ups/:id · tasks · events · runs · settings · notify · alerts · prompts/:name
          notify and alerts queue pg-boss jobs (telegram.send, alerts.notify) for the worker

worker (src/worker)                   placeholder process; pg-boss and Telegram arrive in Phase 4

Postgres (local Supabase)
  every BUILD_PLAN §5 table except Phase 6 and 8, Drizzle schema in src/lib/db/schema.ts, RLS on
  pgboss.*                            job queue tables (pg-boss)
```

- **Runtime:** local Supabase (Postgres, Auth, Studio) via the Supabase CLI. `app` and `worker` run in Compose with Docker or Podman and reach Supabase through `host.docker.internal`.
- **Config:** every environment variable is validated by `src/env.ts` at startup (`src/instrumentation.ts` imports it).
- **Data access:** the app connects to Postgres directly as `postgres` through Drizzle. Supabase's Data API is not used, and RLS with no policies keeps it closed.
- **Rendering:** Next.js 16 with Cache Components. Pages prerender a static shell; anything that reads the session cookie streams in behind `<Suspense>`.
- **Internal API:** route handlers wrap `internalRoute()`, which checks the secret, validates with zod and formats errors. `/api/internal/*` is excluded from the session proxy.
- **n8n client:** `src/lib/n8n/client.ts` posts to `${N8N_BASE_URL}/webhook/<name>`; without `N8N_BASE_URL` it is a logged no-op.
- **AI calls:** everything Next.js sends to a model goes through `aiCall()` in `src/lib/ai/call.ts` (OpenRouter via the Vercel AI SDK). It checks the pause switch and the daily spending cap, logs a `runs` row with tokens, cost and latency, applies a 30 s timeout, and retries once on the job's fallback model.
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
