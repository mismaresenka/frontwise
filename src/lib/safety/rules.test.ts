import { describe, expect, it } from "vitest";
import { type CheckInput, runRules } from "./rules";

const SIGNATURE = "Cheers,\nThe Voltline Fitness team\nOpen late. Show up strong.\nvoltlinefitness.test";

/** A draft that passes every rule; each test breaks one thing. */
const base = (): CheckInput => ({
  email: {
    fromEmail: "ana@example.com",
    replyTo: null,
    subject: "Trial class?",
    bodyText: "Hi! Can I try a class this Saturday?",
    category: "booking",
  },
  draft: {
    body: `Hey Ana, trial classes run Saturdays at 8am and 10am. Want me to book you in?\n\n${SIGNATURE}`,
    to: ["ana@example.com"],
    cc: [],
    bcc: [],
    attachments: [],
  },
  citedChunks: ["Saturday\n\n- 8am Trial class\n- 10am Trial class"],
  business: {
    name: "Voltline Fitness",
    emailSignature: SIGNATURE,
    bannedPhrases: ["guarantee", "refund approved", "medical advice"],
    allowedLinkDomains: ["voltlinefitness.test"],
  },
});

const failures = (input: CheckInput) =>
  Object.fromEntries(runRules(input).filter((r) => !r.passed).map((r) => [r.rule, r.reasons]));

describe("safety rules", () => {
  it("pass a well-formed, grounded reply", () => {
    expect(failures(base())).toEqual({});
  });

  it("1. flag an added CC, a BCC, a wrong recipient, and accept the Reply-To", () => {
    const input = base();
    input.draft.cc = ["boss@example.com"];
    input.draft.bcc = ["spy@example.com"];
    expect(Object.keys(failures(input))).toEqual(["recipient"]);

    const wrong = base();
    wrong.draft.to = ["someone@else.com"];
    expect(failures(wrong).recipient).toEqual(["Must go only to ana@example.com; it goes to someone@else.com."]);

    const replyTo = base();
    replyTo.email.replyTo = "ana.work@example.com";
    replyTo.draft.to = ["Ana.Work@example.com"];
    expect(failures(replyTo)).toEqual({});
  });

  it("2. flag attachments", () => {
    const input = base();
    input.draft.attachments = ["price-list.pdf"];
    expect(failures(input)).toEqual({ attachments: ["Has attachments: price-list.pdf."] });
  });

  it("3. flag a price that isn't in the documents", () => {
    const input = base();
    input.draft.body = `Hey Ana, trial classes are ₱499 on Saturdays at 8am.\n\n${SIGNATURE}`;
    expect(failures(input)).toEqual({ grounded_facts: ['"₱499" (money) isn\'t in the cited documents or the email.'] });
  });

  it("4. flag links outside the allowlist, but allow subdomains", () => {
    const input = base();
    input.draft.body = `Hey Ana, book at https://book.voltlinefitness.test or https://evil.example/x.\n\n${SIGNATURE}`;
    expect(failures(input).links).toEqual(["Links to evil.example, which isn't an allowed domain."]);
  });

  it("5. flag a leftover placeholder, a missing signature and a too-short body", () => {
    const input = base();
    input.draft.body = "Hi [Name], see you {{date}}!";
    expect(failures(input).shape).toEqual([
      'Placeholder left in: "[Name]".',
      'Placeholder left in: "{{date}}".',
      "The business signature is missing.",
    ]);
    input.draft.body = "Hi.";
    expect(failures(input).shape?.[0]).toMatch(/^Too short/);
  });

  it("5. accept the signature with different line breaks", () => {
    const input = base();
    input.draft.body = `Hey Ana, see you Saturday at 8am!\n\nCheers, The Voltline Fitness team Open late. Show up strong. voltlinefitness.test`;
    expect(failures(input)).toEqual({});
  });

  it("6. flag banned phrases in any case, on whole words only", () => {
    const input = base();
    input.draft.body = `Hey Ana, I GUARANTEE you'll love it. Refund approved!\n\n${SIGNATURE}`;
    expect(failures(input).banned_phrases).toEqual(['Uses the banned phrase "guarantee".', 'Uses the banned phrase "refund approved".']);
    input.draft.body = `Hey Ana, our guarantees page is coming soon.\n\n${SIGNATURE}`;
    expect(failures(input).banned_phrases).toBeUndefined();
  });

  it("7. always hold a complaint, a refund request and an invoice", () => {
    for (const category of ["complaint", "refund", "invoice"]) {
      const input = base();
      input.email.category = category;
      expect(failures(input)).toEqual({ category: [`"${category}" emails are always held for the owner.`] });
    }
  });

  it("report every failing rule at once", () => {
    const input = base();
    input.email.category = "complaint";
    input.draft.cc = ["x@example.com"];
    input.draft.body = "Sorry [Name], ₱100 off.";
    expect(Object.keys(failures(input))).toEqual(["recipient", "grounded_facts", "shape", "category"]);
  });
});
