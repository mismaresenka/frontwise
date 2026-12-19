import type { evalRuns } from "@/lib/db/schema";
import { type FrontdeskScores, frontdeskFailureReasons } from "@/lib/evals/frontdesk-score";
import { type InboxScores, failureReasons } from "@/lib/evals/score";

/** Why a result failed, in its suite's words. */
export const resultFailure = (suite: (typeof evalRuns.$inferSelect)["suite"], scores: unknown) => {
  const error = (scores as { error?: string }).error;
  return suite === "inbox" ? failureReasons(error ? null : (scores as InboxScores), error) : frontdeskFailureReasons(error ? null : (scores as FrontdeskScores), error);
};

