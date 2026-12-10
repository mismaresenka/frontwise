# Frontwise

Frontwise is a portfolio project: an AI front desk and inbox assistant for small businesses, demoed with the fictional gym Voltline Fitness.
n8n orchestrates the workflows and the inbox agent; Next.js owns the UI, data, knowledge base, safety checks and the Telegram worker.
It runs locally in Docker (with Supabase through its CLI), is shown in a screen recording, and is never deployed publicly.

## Rules (from BUILD_PLAN.md section 0)

1. Work one phase at a time. Don't start the next phase until the human approves the current one.
2. Plan before coding: write `docs/plans/phase-N.md` (what you'll build, files you'll touch, open questions, risks). Wait for approval if there are open questions.
3. Ask, don't assume. For ambiguous requirements, give 2–3 options with trade-offs and a recommendation, then wait.
4. One branch per phase (`phase-N-short-name`), small Conventional Commits, and a PR into `main` at the end.
5. Prove it works: run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` before calling a phase done.
6. Never weaken a safety rule or a test to make something pass. If a test is wrong, explain why and ask.
7. Tests never send real email or Telegram messages and never call paid APIs. Mock OpenRouter, n8n and Telegram.
8. Check current docs before using a library. Pin versions in `package.json`.
9. Secrets never go in code or Git. Every new env var goes into `.env.example` (fake value) and `src/env.ts` in the same commit.
10. Keep `README.md`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md` and `docs/DECISIONS.md` current.
11. When the human corrects a mistake, log it in `docs/AI_LOG.md`: date, what you did, what was wrong, how it was fixed.
12. End-of-phase report: what was built, how to verify it, decisions made (linked to `DECISIONS.md`), known issues and limitations, questions for the human.

@BUILD_PLAN.md
