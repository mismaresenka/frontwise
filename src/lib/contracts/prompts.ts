import { z } from "zod";

/** GET /api/internal/prompts/:name — the latest version of a prompt; 404 when none exists. */
export const promptResponse = z.object({
  name: z.string(),
  version: z.int().positive(),
  body: z.string(),
});
export type PromptResponse = z.infer<typeof promptResponse>;

/** Optional query: with businessSlug, {{businessName}} and {{emailSignature}} in the body are filled in. */
export const promptQuery = z.object({ businessSlug: z.string().min(1).optional() });
