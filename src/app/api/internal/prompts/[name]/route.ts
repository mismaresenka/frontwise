import { eq } from "drizzle-orm";
import { promptQuery, type PromptResponse } from "@/lib/contracts/prompts";
import { db } from "@/lib/db/client";
import { businesses } from "@/lib/db/schema";
import { ApiError, internalRoute } from "@/lib/internal-api";
import { getLatestPrompt } from "@/lib/prompts";

export const GET = internalRoute({ query: promptQuery }, async ({ params, query }) => {
  const name = params.name ?? "";
  const prompt = await getLatestPrompt(db, name);
  if (!prompt) throw new ApiError(404, "unknown_prompt", `No prompt named "${name}".`);
  if (!query.businessSlug) return { data: prompt satisfies PromptResponse };

  const [business] = await db
    .select({ name: businesses.name, emailSignature: businesses.emailSignature })
    .from(businesses)
    .where(eq(businesses.slug, query.businessSlug));
  if (!business) throw new ApiError(404, "unknown_business", `No business with slug "${query.businessSlug}".`);
  // Function replacements, so a `$` in the signature is kept as written.
  const body = prompt.body
    .replaceAll("{{businessName}}", () => business.name)
    .replaceAll("{{emailSignature}}", () => business.emailSignature);
  return { data: { ...prompt, body } satisfies PromptResponse };
});
