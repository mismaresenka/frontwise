# Phase 0: Foundation

Branch: `phase-0-foundation` · Status: **approved 2026-12-10**; all six questions are decided (see docs/DECISIONS.md D1–D7)

## Goal

A fresh clone that follows the README reaches a logged-in, empty dashboard at `localhost:3000`, and CI is green on the PR (BUILD_PLAN §9, Phase 0).

## What I'll build

1. **Next.js app**: App Router, TypeScript strict with `noUncheckedIndexedAccess`, pnpm, Tailwind, shadcn/ui, ESLint, Prettier, Vitest. I'll check current versions and init commands before installing, and pin them (rule 8).
2. **`src/env.ts`**: zod validation of environment variables at startup. On failure it names each missing or invalid variable and exits. A unit test covers the success and failure cases.
3. **Database**:
   - Supabase CLI config (`supabase/config.jsonc`, the format CLI 3.x uses) with email/password auth and **sign-up disabled**.
   - Drizzle config, plus a schema for `businesses` and `app_settings`. Both get `id` (uuid), `created_at` and `updated_at`; `app_settings` is a single row (§5).
   - First migration.
4. **Seed (`pnpm db:seed`)**, safe to run more than once:
   - Voltline Fitness with the brand details from §2.1: tagline, timezone, email signature, and settings (banned phrases, allowed link domains, follow-up days).
   - The `app_settings` row: assistant not paused, a send limit, a spend cap, and the default model per job from §3.
   - The owner account, created through the Supabase admin API with the service role key.
5. **Auth**:
   - `(auth)/login` page using `@supabase/ssr`.
   - Middleware that sends signed-out users to `/login`.
   - A sign-out button.
6. **App shell**:
   - `(dashboard)` layout with a sidebar: Overview, Inbox, Approvals, Tasks, Knowledge, Runs, Evals, Settings.
   - Each page has an empty state, and the "Frontwise" text wordmark sits in the sidebar.
   - It uses shadcn defaults per §2.1.
7. **Compose file (engine-agnostic)**: one standard `docker-compose.yml` that works with both `docker compose` (MacBook) and `podman-compose` (this Windows machine). `pnpm dev:up` and `pnpm dev:down` call a small `scripts/compose.mjs`. It uses `CONTAINER_ENGINE` (`docker` | `podman`) from `.env` when set; otherwise it uses `docker compose` if that exists, then `podman-compose`. No engine-specific syntax goes in the compose file.
   - `app` runs the Next.js dev server on port 3000.
   - `worker` is a placeholder Node process that loads `env.ts`, logs with pino, and stays alive. pg-boss and Telegram arrive in Phase 4.
   - Both reach Supabase through `host.docker.internal`, and include `extra_hosts` so Linux works too.
8. **Scripts**: `dev:up`, `dev:down`, `db:generate`, `db:migrate`, `db:seed`, `lint`, `typecheck`, `test`, `build`.
9. **CI** (`.github/workflows/ci.yml`): pnpm install, then lint, typecheck, test and build. It uses fake, non-secret env values.
10. **Docs skeleton**:
    - `README.md` with setup steps from a fresh clone.
    - `docs/ARCHITECTURE.md` and `docs/CONTRACTS.md` as stubs.
    - `docs/DECISIONS.md` with entries for the answers below.
    - `docs/AI_LOG.md`, empty.

**Not in Phase 0:** any other tables, internal API routes, pg-boss, Telegram, Ollama or n8n.

**Plugins:** I'll use ui-ux-pro-max only for accessibility and UX checks on the login page and shell: labels, focus states, contrast and keyboard navigation. I won't generate a design system, because §2.1 says the dashboard stays on shadcn defaults.

## Files I'll touch

```
package.json, pnpm-lock.yaml, tsconfig.json, next.config.ts, eslint.config.mjs,
.prettierrc, vitest.config.ts, components.json, postcss.config.mjs
.env.example, .gitignore (incl. .env*, .claude/worktrees/, .claude/settings.local.json)
docker-compose.yml, Dockerfile (dev image shared by app and worker; works with Docker and Podman)
scripts/compose.mjs (picks docker compose or podman-compose; CONTAINER_ENGINE goes in .env.example)
drizzle.config.ts
supabase/config.jsonc, drizzle/* (migrations)
src/env.ts, src/env.test.ts
src/lib/db/schema.ts, src/lib/db/client.ts
src/lib/supabase/server.ts (no browser client needed yet)
src/proxy.ts (Next.js 16 renamed middleware to proxy), src/instrumentation.ts
src/app/layout.tsx, src/app/globals.css
src/app/(auth)/login/{page.tsx,actions.ts}
src/app/(dashboard)/layout.tsx + overview|inbox|approvals|tasks|knowledge|runs|evals|settings/page.tsx
src/components/ui/* (shadcn), src/components/app-sidebar.tsx
src/worker/index.ts
seed/businesses/voltline-fitness.ts, scripts/seed.mts
.github/workflows/ci.yml
README.md, docs/ARCHITECTURE.md, docs/CONTRACTS.md, docs/DECISIONS.md, docs/AI_LOG.md
```

## Open questions

### Q1. Business timezone (§13 Q1)
- **A. `Australia/Sydney`**, as §13 suggests.
- B. Another IANA zone of your choice.

**Recommendation: A.** The timezone decides when things happen in the gym's local time:
- The 07:00 morning briefing (W5).
- When "today" starts and ends for the daily send limit, the spend cap, `/status` counts and the Overview page.
- The staffed hours in the seed data and the free calendar slots offered to customers.
- How "remind me at 3pm" is read.
- When follow-ups are due.

Store it once on `businesses.timezone` and keep all times in UTC in the database.

### Q2. Container engine and the Supabase CLI
**Decided:** Podman on this Windows machine (Podman 5.6.2 and podman-compose 1.5.0 are installed), Docker on the MacBook. The repo must work with both (see item 7).

Still open: how to install the Supabase CLI. It isn't installed, and it talks to the Docker API, so on this machine it has to reach Podman's Docker-compatible endpoint.
- **A.** Add the Supabase CLI as a pinned **pnpm devDependency** (I'll confirm the current package name in the docs), so `pnpm supabase start` works the same on both machines.
- B. Install it globally on each machine (Scoop on Windows, Homebrew on macOS).

**Recommendation: A.** The version is pinned in the repo and nothing has to be installed on either machine.

(Memory: on the WSL provider the VM already sees ~7.7 GiB, so no change is needed; see docs/AI_LOG.md.)

### Q3. Git target for the PR
The plan says "PR into `main` with green CI", but the repo only has `master`, no remote, and no `gh`.
- **A.** Rename `master` to `main`. You create an empty GitHub repo `frontwise` and add it as `origin`. I push the branch, and you open the PR in the browser (or install `gh` and I open it).
- B. Keep `master` as the base branch and update the plan and CLAUDE.md to say `master`.
- C. Stay local only for now: no PR, and CI is verified later.

**Recommendation: A.** CI on a PR is a Phase 0 acceptance criterion and matches the plan.

### Q4. Owner login credentials for the seed
The seed needs an owner email and password. That means new env vars, which §11 doesn't list.
- **A.** Add `OWNER_EMAIL=owner@voltlinefitness.test` and `OWNER_PASSWORD=replace-me` to `.env.example` and `env.ts` (rule 9). You set a real password in `.env`.
- B. Hard-code a demo login in the seed script. It's simpler, but credentials end up in Git.

**Recommendation: A.** It uses a fictional `.test` address and keeps the password out of Git.

### Q5. How much `env.ts` validates in Phase 0
- **A.** Validate only the variables used so far: app, Supabase and owner. Each later phase adds its own variables to `.env.example` and `env.ts` together.
- B. Validate the whole §11 list now. That forces placeholder GHL, Stripe and Telegram values to pass validation, which hides real misconfiguration later.

**Recommendation: A.**

### Q6. Who owns migrations
drizzle-kit and the Supabase CLI each have their own migration runner and tracking table. Using both risks drift.
- **A.** Drizzle owns it. `pnpm db:generate` runs `drizzle-kit generate`, `pnpm db:migrate` runs `drizzle-kit migrate`, and the SQL lives in `drizzle/`. The Supabase CLI is used only to start and stop the local stack.
- B. Supabase owns it. drizzle-kit writes SQL into `supabase/migrations/` (it may have a Supabase filename option; I'll verify in the current docs), and `supabase db reset` applies it. `pnpm db:migrate` then wraps `supabase migration up`.

**Recommendation: A.** One runner, matches the `pnpm db:*` scripts in §4, and keeps Drizzle as the single source of the schema. Supabase Auth's own schema is still managed by Supabase.

## Risks

- **Next.js in Docker on Windows:** file changes on bind mounts often don't trigger hot reload. Mitigation: document `pnpm dev` on the host for editing, as the bundled Next.js local-development guide recommends. (`WATCHPACK_POLLING` doesn't apply to Turbopack, and `watchOptions.pollIntervalMs` is a last resort.)
- **Fail-fast `env.ts` vs CI and builds:** the CI workflow sets fake, non-secret values so `pnpm build` passes. No secrets are needed in CI.
- **Supabase keys change per machine:** the README tells the reader to copy them from `supabase status` into `.env`.
- **Version drift:** Next.js, Tailwind, shadcn and `@supabase/ssr` setup steps change often. I'll follow the current docs and pin exact versions.
- **Supabase CLI on Podman is not officially supported.** It needs a Docker-compatible socket or named pipe; Podman on Windows usually provides `\\.\pipe\docker_engine` (I'll verify this). The analytics/vector container is the usual failure point, so I may set `[analytics] enabled = false` in `supabase/config.toml`. That's harmless for a local demo. If it still fails, I'll stop and ask.
- **Reaching the host from containers:** Docker uses `host.docker.internal`, Podman uses `host.containers.internal`. I'll check whether Podman 5.6 also resolves `host.docker.internal` (or honours `extra_hosts: host-gateway`). If it doesn't, the host name becomes an env var instead of being hard-coded.
- **podman-compose gaps:** it supports less of the Compose spec than Docker does (profiles and `depends_on` conditions are partial). I'll keep the compose file to the basics and test it with both engines where I can. The MacBook path is untested from this machine.

## Decisions taken

Q1 Asia/Manila · Q2 Supabase CLI as a dev dependency · Q3 `master` renamed to `main` · Q4 owner env vars · Q5 per-phase env validation · Q6 Drizzle owns migrations. Details are in docs/DECISIONS.md.
