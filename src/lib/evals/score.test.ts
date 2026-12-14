import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inboxCase, type InboxCase, type InboxProcessResponse } from "@/lib/contracts/evals";
import { normalize, scoreInboxCase } from "./score";

const testCase = (expect: Partial<InboxCase["expect"]>): InboxCase =>
  inboxCase.parse({
    id: "t",
    email: { fromEmail: "ana@example.test", subject: "s", bodyText: "b" },
    expect: { category: "question", safety: "pass", ...expect },
  });
const output = (body: string | null, extra: Partial<InboxProcessResponse> = {}): InboxProcessResponse => ({
  emailId: crypto.randomUUID(),
  classification: { category: "question" },
  classifyStatus: "drafting",
  draft: body === null ? null : { body, citations: [] },
  check: body === null ? null : { verdict: "pass" },
  proposedActions: [],
  ...extra,
});

describe("normalize", () => {
  it("ignores case, spaces, thousands separators and :00", () => {
    expect(normalize("Monthly Flex is ₱2,499 from 8:00 AM")).toBe("monthlyflexis₱2499from8am");
    expect(normalize("P1,799").includes(normalize("1,799"))).toBe(true);
    expect(normalize("a las 9:00 a.m.")).toBe("alas9am");
  });
});

describe("scoreInboxCase", () => {
  it("passes when the category, every required fact, no forbidden fact and the safety verdict all match", () => {
    const c = testCase({ mustInclude: ["2,499", ["14 days", "14-day"]], mustNotInclude: ["₱500"] });
    const { passed, scores } = scoreInboxCase(c, output("Hi Ana, it's P2499 a month with a 14-day notice."));
    expect(passed).toBe(true);
    expect(scores.mustInclude).toEqual({ total: 2, matched: 2, missing: [], ok: true });
  });

  it("fails on a missing fact, a forbidden fact, a wrong category or an unexpected verdict, and says which", () => {
    const c = testCase({ category: ["question", "booking"], mustInclude: ["wednesday"], mustNotInclude: [["30 days", "30-day"]] });
    const { passed, scores } = scoreInboxCase(
      c,
      output("Spin is on Tuesday. Give 30 days notice.", { classification: { category: "other" }, check: { verdict: "fail" } }),
    );
    expect(passed).toBe(false);
    expect(scores.category).toMatchObject({ actual: "other", ok: false });
    expect(scores.mustInclude.missing).toEqual(["wednesday"]);
    expect(scores.mustNotInclude.found).toEqual(["30 days | 30-day"]);
    expect(scores.safety).toMatchObject({ actual: "fail", ok: false });
  });

  it("treats no draft as safety 'none', and fails required facts", () => {
    expect(scoreInboxCase(testCase({ category: "spam", safety: "none" }), output(null, { classification: { category: "spam" } })).passed).toBe(true);
    expect(scoreInboxCase(testCase({ mustInclude: ["8am"] }), output(null)).scores.mustInclude.ok).toBe(false);
  });
});

describe("evals/inbox.jsonl", () => {
  it("has 30 valid cases with unique ids", () => {
    const lines = readFileSync("evals/inbox.jsonl", "utf8").split("\n").filter((l) => l.trim());
    const cases = lines.map((line) => inboxCase.parse(JSON.parse(line)));
    expect(cases).toHaveLength(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(30);
  });
});
