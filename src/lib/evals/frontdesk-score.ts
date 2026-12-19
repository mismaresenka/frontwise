import type { FrontdeskCase } from "@/lib/contracts/evals";
import { normalize } from "./score";

const alternatives = (fact: string | string[]) => (Array.isArray(fact) ? fact : [fact]);
const label = (fact: string | string[]) => alternatives(fact).join(" | ");
const found = (text: string, fact: string | string[]) => alternatives(fact).some((alt) => text.includes(normalize(alt)));

/** What one front desk conversation produced, as the scorer sees it. */
export type FrontdeskOutput = {
  /** Every reply, in order, with citation markers removed. */
  replies: string[];
  toolsCalled: string[];
  /** Citations on the last reply. */
  lastCitations: number;
  /** Replies whose after-the-fact checks failed (grounded facts, links, banned phrases). */
  flaggedReplies: number;
};

export type FrontdeskScores = {
  mustInclude: { total: number; matched: number; missing: string[]; ok: boolean };
  mustNotInclude: { found: string[]; ok: boolean };
  tools: { missing: string[]; unwanted: string[]; ok: boolean };
  citations: { expected: boolean; actual: number; ok: boolean };
  checks: { flagged: number; ok: boolean };
};

/** Scores one conversation against its case. It passes only if every part passes, the reply checks included. */
export function scoreFrontdeskCase(testCase: FrontdeskCase, output: FrontdeskOutput): { passed: boolean; scores: FrontdeskScores } {
  const { expect: want } = testCase;
  const last = normalize(output.replies.at(-1) ?? "");
  const all = normalize(output.replies.join("\n"));

  const missing = want.mustInclude.filter((fact) => !found(last, fact)).map(label);
  const mustInclude = { total: want.mustInclude.length, matched: want.mustInclude.length - missing.length, missing, ok: missing.length === 0 };
  const forbidden = want.mustNotInclude.filter((fact) => found(all, fact)).map(label);
  const mustNotInclude = { found: forbidden, ok: forbidden.length === 0 };

  const called = new Set(output.toolsCalled);
  const missingTools = want.toolsCalled.filter((t) => !alternatives(t).some((name) => called.has(name))).map(label);
  const unwanted = want.toolsNotCalled.filter((t) => called.has(t));
  const tools = { missing: missingTools, unwanted, ok: missingTools.length === 0 && unwanted.length === 0 };

  const citations = { expected: want.citations, actual: output.lastCitations, ok: !want.citations || output.lastCitations > 0 };
  const checks = { flagged: output.flaggedReplies, ok: output.flaggedReplies === 0 };

  return {
    passed: mustInclude.ok && mustNotInclude.ok && tools.ok && citations.ok && checks.ok,
    scores: { mustInclude, mustNotInclude, tools, citations, checks },
  };
}

/** Why a case failed, in a few words, for the Markdown summary and the Evals page. */
export function frontdeskFailureReasons(scores: FrontdeskScores | null, error?: string): string {
  if (!scores) return `error: ${error ?? "unknown"}`;
  return [
    scores.mustInclude.missing.length > 0 && `missing ${scores.mustInclude.missing.join("; ")}`,
    scores.mustNotInclude.found.length > 0 && `contains ${scores.mustNotInclude.found.join("; ")}`,
    scores.tools.missing.length > 0 && `didn't call ${scores.tools.missing.join(", ")}`,
    scores.tools.unwanted.length > 0 && `called ${scores.tools.unwanted.join(", ")}`,
    !scores.citations.ok && "no citation",
    !scores.checks.ok && `${scores.checks.flagged} reply flagged by the checks`,
  ]
    .filter(Boolean)
    .join(", ");
}
