import { z } from "zod";

/** GET /api/internal/prompts/:name — the latest version of a prompt; 404 when none exists. */
export const promptResponse = z.object({
  name: z.string(),
  version: z.int().positive(),
  body: z.string(),
});
export type PromptResponse = z.infer<typeof promptResponse>;
