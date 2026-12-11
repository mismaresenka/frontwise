import { sql } from "@/lib/db/client";
import type { Embedder } from "./embed";

export type SearchResult = {
  chunkId: string;
  content: string;
  heading: string;
  score: number;
  documentId: string;
  documentTitle: string;
  effectiveDate: string | null;
  superseded: boolean;
};

const CANDIDATES = 20; // per method, before fusion
const RRF_K = 60; // standard reciprocal rank fusion constant
// Outdated documents stay findable but rank below current ones that match as well (DECISIONS D21).
const SUPERSEDED_WEIGHT = 0.5;

/**
 * Hybrid search over one business's chunks: vector similarity (cosine, HNSW) and Postgres full-text
 * search, each top 20, merged with reciprocal rank fusion. Full-text terms are OR'd, so a natural
 * question matches chunks containing any of its words (ranked by how well they match).
 */
export async function searchKnowledge(
  input: { businessId: string; query: string; limit?: number },
  embedder: Embedder,
): Promise<SearchResult[]> {
  const vector = JSON.stringify(await embedder.embedQuery(input.query));
  const limit = input.limit ?? 5;

  const rows = await sql<(Omit<SearchResult, "score"> & { score: string })[]>`
    with q as (
      select nullif(replace(plainto_tsquery('english', ${input.query})::text, '&', '|'), '')::tsquery as tsq
    ),
    vec as (
      select c.id, row_number() over (order by c.embedding <=> ${vector}::vector) as r
      from document_chunks c
      where c.business_id = ${input.businessId} and c.embedding is not null
      order by c.embedding <=> ${vector}::vector
      limit ${CANDIDATES}
    ),
    fts as (
      select c.id, row_number() over (order by ts_rank_cd(c.tsv, q.tsq) desc) as r
      from document_chunks c, q
      where c.business_id = ${input.businessId} and q.tsq is not null and c.tsv @@ q.tsq
      order by ts_rank_cd(c.tsv, q.tsq) desc
      limit ${CANDIDATES}
    )
    select c.id as "chunkId", c.content, c.heading_path as heading, d.id as "documentId",
      d.title as "documentTitle", d.effective_date::text as "effectiveDate", d.superseded,
      ((coalesce(1.0 / (${RRF_K}::float8 + vec.r), 0) + coalesce(1.0 / (${RRF_K}::float8 + fts.r), 0))
        * case when d.superseded then ${SUPERSEDED_WEIGHT}::float8 else 1 end)::float8 as score
    from (select id from vec union select id from fts) hit
    join document_chunks c on c.id = hit.id
    join documents d on d.id = c.document_id
    left join vec on vec.id = hit.id
    left join fts on fts.id = hit.id
    order by score desc, c.id
    limit ${limit}
  `;
  return rows.map((row) => ({ ...row, score: Number(row.score) }));
}
