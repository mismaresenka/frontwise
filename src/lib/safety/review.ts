import { generateText, Output } from "ai";
import { z } from "zod";
import { providerOf } from "@/config/models";
import { aiCall } from "@/lib/ai/call";
import { db } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { getLatestPrompt } from "@/lib/prompts";

export const reviewIssue = z.object({
  type: z.enum(["made_up_fact", "wrong_tone", "promise", "privacy", "other"]),
  quote: z.string(),
  reason: z.string(),
});
const reviewOutput = z.object({ verdict: z.enum(["pass", "fail"]), issues: z.array(reviewIssue) });

export type ReviewResult = {
  verdict: "pass" | "fail";
  issues: z.infer<typeof reviewIssue>[];
  /** The reviewing model, when the review ran. */
  model?: string;
  /** Why the review couldn't run; the draft is then held (fail closed). */
  error?: string;
};

/**
 * The second-model review (BUILD_PLAN §8). Fails closed: if it can't run (no allowed model, error, timeout,
 * spending cap, missing prompt), the verdict is "fail" with the reason, so the draft is held.
 */
export async function reviewDraft(input: {
  businessName: string;
  emailId: string;
  email: { fromEmail: string; subject: string; bodyText: string };
  draftBody: string;
  /** The model that wrote the draft; the reviewer must come from a different provider. */
  draftModel: string | null;
  citedChunks: { id: string; content: string }[];
}): Promise<ReviewResult> {
  const failClosed = (error: string): ReviewResult => ({ verdict: "fail", issues: [], error });

  // Without the drafter's model we can't prove the providers differ.
  if (!input.draftModel) return failClosed("The draft's model is unknown, so a different-provider review can't be guaranteed.");
  const drafter = providerOf(input.draftModel);

  const prompt = await getLatestPrompt(db, "safety-review");
  if (!prompt) return failClosed("The safety-review prompt is missing: run `pnpm db:seed`.");

  try {
    let model: string | undefined;
    const result = await aiCall(
      {
        job: "safety_review",
        kind: "safety_review",
        emailId: input.emailId,
        payload: { promptVersion: prompt.version, draftModel: input.draftModel },
        canUse: (m) => providerOf(m) !== drafter,
      },
      (call) => {
        model = typeof call.model === "string" ? call.model : call.model.modelId;
        return generateText({
          ...call,
          output: Output.object({ schema: reviewOutput }),
          system: prompt.body.replaceAll("{{businessName}}", input.businessName),
          prompt: [
            `<email from="${input.email.fromEmail}" subject="${input.email.subject}">\n${input.email.bodyText}\n</email>`,
            `<draft>\n${input.draftBody}\n</draft>`,
            ...input.citedChunks.map((c) => `<excerpt id="${c.id}">\n${c.content}\n</excerpt>`),
          ].join("\n\n"),
        });
      },
    );
    const { verdict, issues } = result.output;
    // Any issue fails the draft, whatever verdict the model wrote.
    return { verdict: verdict === "pass" && issues.length === 0 ? "pass" : "fail", issues, model };
  } catch (err) {
    logger.warn({ err, emailId: input.emailId }, "safety review couldn't run; holding the draft");
    return failClosed(`The safety review couldn't run: ${err instanceof Error ? err.message : String(err)}`);
  }
}
