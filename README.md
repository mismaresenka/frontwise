# Frontwise

An AI front desk and inbox assistant for small businesses, demoed with a fictional gym, **Voltline Fitness**. n8n runs the workflows and the inbox agent; this Next.js app owns the dashboard, data, knowledge base, safety checks, the public front desk chat and the Telegram worker. It runs locally and is shown in a screen recording; it is never deployed.

> Status: Phase 6 (front desk chat). See [BUILD_PLAN.md](BUILD_PLAN.md) for the full plan, [docs/DECISIONS.md](docs/DECISIONS.md) for decisions and [docs/AI_LOG.md](docs/AI_LOG.md) for the AI mistakes log.

## Requirements

- Node.js 22.9 or newer and pnpm 10 (`corepack enable`)
- A container engine: **Docker** (Docker Desktop with `docker compose`) or **Podman** (`podman` and `podman-compose`). The scripts detect which one you have; set `CONTAINER_ENGINE=docker|podman` in `.env` to choose explicitly.
- About 10 GB of free disk space on the drive that holds your container images (Supabase alone pulls several GB).

The Supabase CLI is a pinned dev dependency, so there is nothing else to install.

## Setup from a fresh clone

```bash
pnpm install

# 1. Start the container engine (Podman only; Docker Desktop starts on its own)
podman machine start

# 2. Start local Supabase (first run pulls images and takes a few minutes)
pnpm supabase start

# 3. Create .env and fill in the keys
cp .env.example .env
pnpm env:supabase             # writes this machine's Supabase keys into .env
                              # (run it again after switching machines: each local Supabase has its own keys)
# then set OWNER_PASSWORD (8+ characters)
# optional: TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_CHAT_ID (see "Telegram bot" below)

# 4. Create the tables and seed Voltline Fitness and the owner login
pnpm db:migrate
pnpm db:seed

# 5. Start the app and worker containers
pnpm dev:up
```

Open http://localhost:3000 and sign in with `OWNER_EMAIL` and `OWNER_PASSWORD` from `.env`. Sign-up is disabled; the seed creates the only account. `pnpm smoke` checks the sign-in flow and every page from the command line.

The first `pnpm dev:up` builds the image and can take several minutes (longer on Podman, which copies `node_modules` into a volume on first start). Inside a container on Windows, hot reload may miss file changes; for editing, `pnpm dev` on the host is faster.

Stop everything with `pnpm dev:down`. To run the app on the host instead of in a container, use `pnpm dev` (and `pnpm worker` in a second terminal).

### After pulling changes from another machine

1. Run `pnpm install`, `pnpm env:supabase`, `pnpm db:migrate` and `pnpm db:seed` (the seed brings new prompts and business settings, such as the front desk's trial slots; it's safe to rerun).
2. If `package.json` or `pnpm-lock.yaml` changed, the `app` and `worker` containers still hold their old `node_modules` in volumes, and you'll see "Module not found".
   - **Docker:** `node scripts/compose.mjs up -d --build --force-recreate --renew-anon-volumes app worker`
   - **Podman:** podman-compose names these volumes and reattaches them to new containers, so remove them first. Run this in PowerShell:
     ```powershell
     podman rm -f frontwise_app_1 frontwise_worker_1
     podman volume ls --format "{{.Name}}" | Select-String "^frontwise_(app|worker)_" | ForEach-Object { podman volume rm $_.ToString() }
     node --env-file-if-exists=.env scripts/compose.mjs up -d --build app worker
     ```

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm dev:up` / `pnpm dev:down` | Start or stop Supabase and the Compose services (`app`, `worker`, `ollama`) |
| `pnpm dev` | Next.js dev server on the host |
| `pnpm worker` | Worker process on the host |
| `pnpm db:generate` | Generate a SQL migration from `src/lib/db/schema.ts` into `drizzle/` |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:seed` | Seed the demo business, app settings, prompts, knowledge documents (needs Ollama running) and owner login. Safe to rerun |
| `pnpm eval:inbox --model <id> [--model <id>] [--only <case,ids>]` | Run the 30 emails in `evals/inbox.jsonl` through W1 in test mode, once per model (W1 must be active in n8n; costs real OpenRouter credit, about $0.01 per email). Results go to the Evals page and `evals/results/` |
| `pnpm eval:frontdesk --model <id> [--model <id>] [--only <case,ids>]` | Run the 30 conversations in `evals/frontdesk.jsonl` through the front desk agent in-process, once per model (needs Ollama; costs real OpenRouter credit, about $0.01 per conversation). Results go to the Evals page and `evals/results/` |
| `pnpm env:supabase` | Copy this machine's local Supabase anon and service role keys into `.env`. Run it after switching machines |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` | The checks CI runs. `pnpm test` needs Supabase running: it creates and migrates its own `frontwise_test` database |
| `pnpm smoke` | Sign-in and page smoke test against the running app |
| `pnpm e2e:inbox` | End-to-end check of the inbox flow against `pnpm start` (no paid calls) |
| `pnpm telegram:sample` | Send one sample draft to your Telegram bot for approval (needs the app and worker running; no paid calls) |
| `pnpm n8n:up` / `pnpm n8n:down` | Start or stop n8n (http://localhost:5678); see `docs/CONTRACTS.md` for building W1–W7 |
| `pnpm test:rag` | Retrieval test (10 questions, top 3) against the real local Ollama; not run in CI |
| `pnpm seed:pdf` | Regenerate the seed membership-terms PDF |

To imitate n8n by hand, open `scripts/http/internal.http` (or `inbox.http` for the whole inbox flow) in VS Code (REST Client) or a JetBrains IDE. It reads `INTERNAL_API_SECRET` from `.env`.

## Telegram bot

The worker runs the owner's bot (long polling, so no public URL or tunnel is needed).

1. In Telegram, message **@BotFather**, send `/newbot`, and put the token in `.env` as `TELEGRAM_BOT_TOKEN`.
2. Send your new bot any message, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and put `message.chat.id` in `.env` as `TELEGRAM_OWNER_CHAT_ID`.
3. Start the worker (`pnpm dev:up`, or `pnpm worker` on the host). Send the bot `/status`.

Run **one** worker at a time: two processes polling the same token make Telegram answer 409, and the worker logs it. Without the two variables the worker runs without the bot, and Telegram messages wait in the queue until it's set up.

| In Telegram | What happens |
| --- | --- |
| **Approve** / **Reject** on a draft | Same checks as the dashboard (pause switch, daily send limit). Approve queues the send through n8n W2 |
| **Edit** | The bot asks what to change; reply to that message and n8n W3 writes a new version, which arrives as a new approval |
| `/status` | Paused or running, today's counts and AI spend |
| `/pause`, `/resume` | Stop or restart all sending |
| Any other text | Goes to the assistant (n8n W4), for example "remind me to call Ana at 3pm" |

## Local services

| Service | URL |
| --- | --- |
| Dashboard | http://localhost:3000 |
| Front desk chat (public) | http://localhost:3000/b/voltline-fitness/chat |
| Supabase API | http://127.0.0.1:54321 |
| Supabase Studio | http://127.0.0.1:54323 |
| Ollama (embeddings) | http://127.0.0.1:11434 |
| n8n (after `pnpm n8n:up`) | http://localhost:5678 |
| Postgres | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` |
