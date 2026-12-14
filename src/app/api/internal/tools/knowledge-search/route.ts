import { eq } from "drizzle-orm";
import { knowledgeSearchRequest, type KnowledgeSearchResponse } from "@/lib/contracts/knowledge";
import { db } from "@/lib/db/client";
import { businesses } from "@/lib/db/schema";
import { faultMessage, faultOn } from "@/lib/faults";
import { ApiError, internalRoute } from "@/lib/internal-api";
import { EmbeddingsError, ollamaEmbedder } from "@/lib/rag/embed";
import { searchKnowledge } from "@/lib/rag/search";

export const POST = internalRoute({ body: knowledgeSearchRequest }, async ({ body }) => {
  if (await faultOn("knowledge_search")) throw new ApiError(503, "injected_fault", faultMessage("knowledge_search"));
  const [business] = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.slug, body.businessSlug));
  if (!business) throw new ApiError(404, "unknown_business", `No business with slug "${body.businessSlug}".`);

  try {
    const results = await searchKnowledge({ businessId: business.id, query: body.query, limit: body.limit }, ollamaEmbedder());
    return {
      data: {
        results: results.map(({ chunkId, content, heading, score, documentTitle, effectiveDate, superseded }) => ({
          chunkId,
          content,
          heading,
          score,
          documentTitle,
          effectiveDate,
          superseded,
        })),
      } satisfies KnowledgeSearchResponse,
    };
  } catch (err) {
    // n8n retries on 5xx; a clear code tells the owner Ollama is the problem.
    if (err instanceof EmbeddingsError) throw new ApiError(503, "embeddings_unavailable", err.message);
    throw err;
  }
});
