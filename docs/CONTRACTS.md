# Contracts between n8n and Next.js

Every payload is a zod schema in `src/lib/contracts/*.ts` and is documented here (BUILD_PLAN.md §6).

## Authentication

- **n8n → Next.js:** header `x-internal-secret: $INTERNAL_API_SECRET` on every `/api/internal/*` route; missing or wrong secret → `401`.
- **Next.js and worker → n8n:** header `x-n8n-secret: $N8N_WEBHOOK_SECRET`, checked by the n8n Webhook nodes (Header Auth).
- **Pause switch:** when `app_settings.assistant_paused` is true, endpoints that lead to sending return `423` with `{ "paused": true }`.

## Endpoints

None yet. The internal API starts in Phase 1; the inbox endpoints follow in Phase 3.
