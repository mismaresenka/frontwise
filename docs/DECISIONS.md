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
