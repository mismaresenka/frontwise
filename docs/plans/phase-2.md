# Phase 2: AI layer and knowledge base

Branch: `phase-2-ai-knowledge` · Status: **approved 2026-12-11** ("approved, go with your recommendations"): Q1 B with `google/gemini-3.7-flash` as the fallback, Q2 A, Q3 A, Q4 A

## Goal

An AI layer that every Next.js AI call goes through, plus a knowledge base that turns the gym's documents into searchable chunks (BUILD_PLAN §9, Phase 2).

**Done when**
- 10 seeded test queries return the right chunk in the top 3. This test runs against the real local Ollama, outside CI.
- The current cancellation policy outranks the outdated one for the conflicting query.

## What I'll build

1. **AI layer (`src/lib/ai/`)**
   - `client.ts`: OpenRouter through the Vercel AI SDK (`ai` 7.1.4, `@openrouter/ai-sdk-provider` 3.1.0).
   - `models.ts`: job → model, read from `app_settings.models`, plus one fallback per job (Q1).
   - `call.ts`: one wrapper for every AI call Next.js makes. It:
     - checks the pause switch where the job leads to sending, and the daily spending cap, before calling;
     - logs a `runs` row (tokens, cost, latency, model);
     - applies a timeout (30 s by default);
     - retries once on the fallback model when the primary errors.
   - Cost uses the figure OpenRouter reports (usage accounting) and falls back to `computeCost()` from Phase 1.
   - Tests mock OpenRouter with msw. Nothing calls a paid API.
   - Nothing in Phase 2 calls a chat model for real yet: the safety review (Phase 3) and the front desk (Phase 6) are the first users.
2. **Prompts:** `src/lib/ai/prompts/inbox-agent.md` and `revise-draft.md`, versioned into `prompts` by the existing seed loader. n8n fetches them through `/api/internal/prompts/:name` (Phase 3).
3. **Embeddings (`src/lib/rag/embed.ts`)**
   - An `Embedder` interface with one Ollama implementation, using plain `fetch` to `POST /api/embed`.
   - `nomic-embed-text`, 768 dimensions, with the model's required task prefixes (`search_document:` for chunks, `search_query:` for queries).
   - An `ollama` service in Compose, which pulls the model on first start.
4. **Ingestion (`src/lib/rag/`)**
   - Upload pdf, md, txt or csv (10 MB maximum).
   - Extract the text: `unpdf` for PDFs; CSV rows become "column: value" lines under a heading.
   - Split by heading into chunks of about 500–800 tokens with a small overlap, keeping the heading path (for example `Pricing › Day passes`).
   - Embed, then store in `document_chunks`. A document's status goes `pending → indexed | failed`, with the error saved.
   - Re-index and delete.
5. **Hybrid search (`src/lib/rag/search.ts`)**
   - Vector similarity (HNSW, cosine) and Postgres full-text search, each top 20, merged with reciprocal rank fusion (k = 60).
   - Always filtered by business. Outdated documents are handled per Q4.
6. **Endpoint:** `POST /api/internal/tools/knowledge-search`, taking `{ businessSlug, query, limit? }` and returning `{ results: [{ chunkId, content, heading, score, documentTitle }] }`. Contract in `src/lib/contracts/knowledge.ts` and `docs/CONTRACTS.md`.
7. **Knowledge page:** upload, a document list with status and errors, re-index, delete, and a "test a search" box showing the ranked chunks and their scores.
8. **Seed documents (`seed/documents/voltline-fitness/`)**, deliberately a bit messy:
   - a pricing table (CSV)
   - a class timetable
   - membership terms (PDF)
   - the current cancellation policy
   - an FAQ
   - an **outdated** cancellation policy with an older date that conflicts with the current one

   The seed script ingests them.
9. **Retrieval test:** `evals/retrieval.test.ts` with 10 queries, each with an expected chunk, run with `pnpm test:rag` against the real Ollama. `pnpm test` (CI) skips it.

## Files I'll touch

- **New:**
  - `src/lib/ai/{client,models,call}.ts` with tests, and `src/lib/ai/prompts/*.md`
  - `src/lib/rag/{extract,chunk,embed,ingest,search}.ts` with tests
  - `src/lib/contracts/knowledge.ts`
  - `src/app/api/internal/tools/knowledge-search/route.ts`
  - `src/app/(dashboard)/knowledge/*` (page, actions, upload form, search box)
  - `seed/documents/voltline-fitness/*`
  - `evals/retrieval.test.ts`
  - a migration for the document changes in Q3 and Q4
- **Changed:**
  - `src/lib/db/schema.ts`
  - `src/config/models.ts` (fallbacks; prices only if verified)
  - `src/env.ts` and `.env.example` (`OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL`, `EMBEDDINGS_BASE_URL`, `EMBEDDINGS_MODEL`, `EMBEDDINGS_DIM`)
  - `scripts/seed.mts`, `docker-compose.yml`, `package.json`, `vitest.config.mts`
  - README, ARCHITECTURE, CONTRACTS, DECISIONS

## Open questions

### Q1. Fallback model per job
BUILD_PLAN asks for one fallback per job, used when the primary errors.
- **A.** `x-ai/grok-4.7`, the same provider with a known price (in the price table already). It's simple, but it doesn't help when xAI itself is down.
- B. A model from another provider (for example a Claude or Gemini model). It survives an xAI outage, but I'd verify its OpenRouter price before adding it.

**Recommendation: B** if you want the fallback to cover outages; that's the reason fallbacks exist. Tell me which model, or I'll propose one with its verified price. Otherwise A. Either way the fallback is editable in Settings next to the primary.

### Q2. Where Ollama runs on this PC
BUILD_PLAN puts Ollama in Compose. On this Windows PC, Podman can't use the GPU, so it runs on the CPU. That's fine for embeddings. The `ollama/ollama` image is several GB, though, and the Podman disk is on D:, which filled up once already.
- **A.** The `ollama` service in Compose as planned, with its port published so `pnpm dev` on the host reaches it at `127.0.0.1:11434`.
- B. Same Compose service, but on this PC you install the native Ollama app instead and point `EMBEDDINGS_BASE_URL` at it. The Compose service stays for the MacBook and the README.

**Recommendation: A**, if D: has about 10 GB free (I'll check before pulling). The setup stays the same on both machines.

### Q3. Where uploaded files are kept (`documents.file_path`)
The original file is needed to re-index.
- **A.** A gitignored `storage/documents/<business>/<id>.<ext>` folder in the project. It's simple, and the Compose `app` already mounts the project.
- B. Supabase Storage, which runs locally. It's more "real", but adds a bucket, policies and another client.

**Recommendation: A.** Frontwise is never deployed, and `pnpm demo:reset` (Phase 9) can wipe and reseed the folder.

### Q4. How the current policy outranks the outdated one
Ranking alone won't reliably put the current policy first. Both texts match the same query.
- **A.** Add `documents.effective_date` and a `superseded` flag; the seed marks the old policy. Search keeps superseded chunks but ranks them below current ones, and every result carries its document's date, so the agent can see the conflict.
- B. Exclude superseded documents from search. The outranking is trivially true, but the "messy data" part of the demo disappears.
- C. Only a recency boost from `effective_date`. That's automatic, but a newer document isn't always the current policy.

**Recommendation: A.** It's predictable and testable, and the Knowledge page gets a "mark as outdated" toggle.

## Decided without asking (tell me if you disagree)

- **Ingestion runs inside the upload action**, not as a worker job. The worker's job processing arrives in Phase 4, and the seed files are small. The code will carry a `shortcut:` comment.
- **Token counts are estimated** (about 4 characters per token) rather than taken from a tokenizer package. Chunk sizes are a target, not a hard limit.
- **Embedding calls aren't logged to `runs`**: they're local and free. Only OpenRouter calls are logged.
- **The spending cap counts today in the business's timezone** (Asia/Manila) by summing `runs.cost_usd`.
- **The membership-terms PDF is generated once** by a small dev script and committed, so PDF extraction is exercised with a real file.

## Risks

- **Disk and memory:** the Ollama image and model take several GB on D:. The Next.js dev server used about 7.7 GB of RAM at the end of Phase 1, so Ollama and the dev server together may be tight on 16 GB. I'll check free space and memory before pulling and starting anything.
- **CPU embeddings are slow:** seeding embeds a few dozen chunks, which should take seconds to a minute.
- **AI SDK 7 is new:** I'll follow its current docs, and the OpenRouter provider's, for usage and cost fields rather than memory.
- **Retrieval quality on messy data:** if a query misses the top 3, I'll adjust chunking or the documents' wording. I won't loosen the test.
