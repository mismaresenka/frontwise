import type { PromptResponse } from "@/lib/contracts/prompts";
import { db } from "@/lib/db/client";
import { ApiError, internalRoute } from "@/lib/internal-api";
import { getLatestPrompt } from "@/lib/prompts";

export const GET = internalRoute({}, async ({ params }) => {
  const name = params.name ?? "";
  const prompt = await getLatestPrompt(db, name);
  if (!prompt) throw new ApiError(404, "unknown_prompt", `No prompt named "${name}".`);
  return { data: prompt satisfies PromptResponse };
});
