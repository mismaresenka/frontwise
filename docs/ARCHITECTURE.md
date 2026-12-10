# Architecture

Frontwise has two sides that share one core (see BUILD_PLAN.md §1):

- **n8n** orchestrates: Gmail, Calendar and Tasks, the inbox AI agent, schedules and the error workflow.
- **Next.js** is the product: dashboard, database, knowledge base, safety checks, front desk chat, Stripe signup, and the worker (pg-boss jobs and the Telegram bot).

n8n calls Next.js tool endpoints under `/api/internal/*`; Next.js and the worker call n8n webhooks. Contracts live in [CONTRACTS.md](CONTRACTS.md).

## What exists after Phase 0

```
Browser ──► src/proxy.ts (refresh Supabase session, redirect signed-out users to /login)
              │
              ├─► (auth)/login        server action → Supabase Auth (email + password)
              └─► (dashboard)/*       app shell and empty pages

worker (src/worker)                   placeholder process; pg-boss and Telegram arrive in Phase 4

Postgres (local Supabase)
  businesses, app_settings            Drizzle schema in src/lib/db/schema.ts, RLS on
```

- **Runtime:** local Supabase (Postgres, Auth, Studio) via the Supabase CLI. `app` and `worker` run in Compose with Docker or Podman and reach Supabase through `host.docker.internal`.
- **Config:** every environment variable is validated by `src/env.ts` at startup (`src/instrumentation.ts` imports it).
- **Data access:** the app connects to Postgres directly as `postgres` through Drizzle. Supabase's Data API is not used, and RLS with no policies keeps it closed.
- **Rendering:** Next.js 16 with Cache Components. Pages prerender a static shell; anything that reads the session cookie streams in behind `<Suspense>`.
