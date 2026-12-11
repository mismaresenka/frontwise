import { z } from "zod";

/** POST /api/internal/tools/knowledge-search: the inbox agent's document search tool. */
export const knowledgeSearchRequest = z.object({
  businessSlug: z.string().min(1),
  query: z.string().trim().min(1).max(1000),
  limit: z.int().min(1).max(20).default(5),
});
export type KnowledgeSearchRequest = z.input<typeof knowledgeSearchRequest>;

export const knowledgeSearchResponse = z.object({
  results: z.array(
    z.object({
      chunkId: z.uuid(),
      content: z.string(),
      heading: z.string(),
      score: z.number(),
      documentTitle: z.string(),
      /** YYYY-MM-DD, when the document took effect; null if unknown. */
      effectiveDate: z.string().nullable(),
      /** True for an outdated document: prefer a current result when they conflict. */
      superseded: z.boolean(),
    }),
  ),
});
export type KnowledgeSearchResponse = z.infer<typeof knowledgeSearchResponse>;
