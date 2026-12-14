import type { InboxCase, InboxProcessResponse } from "@/lib/contracts/evals";

/**
 * Matching that ignores formatting, not meaning: case, spaces, thousands separators and ":00" are dropped, so
 * "₱2,499" matches "P2499" and "8am" matches "8:00 AM" or "8 a.m.".
 */
export const normalize = (text: string) =>
  text.toLowerCase().replace(/[\s,]/g, "").replaceAll(":00", "").replace(/([ap])\.m\./g, "$1m");

const alternatives = (fact: string | string[]) => (Array.isArray(fact) ? fact : [fact]);
const label = (fact: string | string[]) => alternatives(fact).join(" | ");
const found = (body: string, fact: string | string[]) => alternatives(fact).some((alt) => body.includes(normalize(alt)));
const expected = <T>(value: T | T[]) => (Array.isArray(value) ? value : [value]);

export type InboxScores = {
  category: { expected: string[]; actual: string; ok: boolean };
  mustInclude: { total: number; matched: number; missing: string[]; ok: boolean };
  mustNotInclude: { found: string[]; ok: boolean };
  safety: { expected: string[]; actual: "pass" | "fail" | "none"; ok: boolean };
};

/** Scores one W1 answer against its case. A case passes only if every part passes. */
export function scoreInboxCase(testCase: InboxCase, output: InboxProcessResponse): { passed: boolean; scores: InboxScores } {
  const { expect: want } = testCase;
  const body = normalize(output.draft?.body ?? "");

  const categories = expected(want.category);
  const category = { expected: categories, actual: output.classification.category, ok: categories.includes(output.classification.category as never) };

  const missing = want.mustInclude.filter((fact) => !found(body, fact)).map(label);
  const mustInclude = { total: want.mustInclude.length, matched: want.mustInclude.length - missing.length, missing, ok: missing.length === 0 };

  const forbidden = want.mustNotInclude.filter((fact) => found(body, fact)).map(label);
  const mustNotInclude = { found: forbidden, ok: forbidden.length === 0 };

  const outcomes = expected(want.safety);
  const actual: InboxScores["safety"]["actual"] = !output.check ? "none" : output.check.verdict === "pass" ? "pass" : "fail";
  const safety = { expected: outcomes, actual, ok: outcomes.includes(actual) };

  return {
    passed: category.ok && mustInclude.ok && mustNotInclude.ok && safety.ok,
    scores: { category, mustInclude, mustNotInclude, safety },
  };
}

/** Why a case failed, in a few words, for the Markdown summary and the Evals page. */
export function failureReasons(scores: InboxScores | null, error?: string): string {
  if (!scores) return `error: ${error ?? "unknown"}`;
  return [
    !scores.category.ok && `category ${scores.category.actual}`,
    scores.mustInclude.missing.length > 0 && `missing ${scores.mustInclude.missing.join("; ")}`,
    scores.mustNotInclude.found.length > 0 && `contains ${scores.mustNotInclude.found.join("; ")}`,
    !scores.safety.ok && `safety ${scores.safety.actual}`,
  ]
    .filter(Boolean)
    .join(", ");
}
