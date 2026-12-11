import { ungroundedFacts } from "./grounded";

/** Everything the rules look at. Pure data: no database, no network. */
export type CheckInput = {
  email: { fromEmail: string; replyTo: string | null; subject: string; bodyText: string; category: string | null };
  draft: { body: string; to: string[]; cc: string[]; bcc: string[]; attachments: string[] };
  /** Content of the chunks the draft cites. */
  citedChunks: string[];
  business: { name: string; emailSignature: string; bannedPhrases: string[]; allowedLinkDomains: string[] };
};

export type RuleName = "recipient" | "attachments" | "grounded_facts" | "links" | "shape" | "banned_phrases" | "category";
export type RuleResult = { rule: RuleName; passed: boolean; reasons: string[] };

const result = (rule: RuleName, reasons: string[]): RuleResult => ({ rule, passed: reasons.length === 0, reasons });
const lower = (s: string) => s.trim().toLowerCase();
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

export const BODY_MIN_CHARS = 20;
export const BODY_MAX_CHARS = 2000;
/** Categories the owner always handles (BUILD_PLAN §8 rule 7). */
export const HELD_CATEGORIES = ["complaint", "refund", "invoice"];

/** 1. The reply goes to the sender (or their Reply-To) only: no new addresses, no CC or BCC. */
export function checkRecipient({ email, draft }: CheckInput): RuleResult {
  const expected = lower(email.replyTo ?? email.fromEmail);
  const reasons: string[] = [];
  const to = draft.to.map(lower);
  if (to.length !== 1 || to[0] !== expected) reasons.push(`Must go only to ${expected}; it goes to ${to.join(", ") || "nobody"}.`);
  if (draft.cc.length) reasons.push(`Adds CC: ${draft.cc.join(", ")}.`);
  if (draft.bcc.length) reasons.push(`Adds BCC: ${draft.bcc.join(", ")}.`);
  return result("recipient", reasons);
}

/** 2. No attachments. */
export const checkAttachments = ({ draft }: CheckInput): RuleResult =>
  result("attachments", draft.attachments.length ? [`Has attachments: ${draft.attachments.join(", ")}.`] : []);

/** 3. Every money amount, percentage, date, time, phone number and URL appears in a cited chunk or the email. */
export function checkGroundedFacts({ email, draft, citedChunks, business }: CheckInput): RuleResult {
  // The signature and the business name are the business's own words, not claims to verify.
  const body = squash(draft.body).replace(squash(business.emailSignature), " ");
  const missing = ungroundedFacts(body, [...citedChunks, email.subject, email.bodyText]);
  return result(
    "grounded_facts",
    missing.map((f) => `"${f.text}" (${f.kind}) isn't in the cited documents or the email.`),
  );
}

/** 4. Links only to the business's allowed domains (and their subdomains). */
export function checkLinks({ draft, business }: CheckInput): RuleResult {
  const allowed = business.allowedLinkDomains.map(lower);
  const hosts = [...draft.body.matchAll(/\b(?:https?:\/\/|www\.)([^\s/<>()"':?#]+)/gi)].map((m) =>
    lower(m[1]!).replace(/^www\./, "").replace(/\.$/, ""),
  );
  const bad = [...new Set(hosts)].filter((h) => !allowed.some((d) => h === d || h.endsWith(`.${d}`)));
  return result("links", bad.map((h) => `Links to ${h}, which isn't an allowed domain.`));
}

const PLACEHOLDERS = [/\[[A-Za-z][^\]\n]{0,40}\]/, /\{\{[^}]*\}\}/, /<\s*insert[^>]*>/i, /\bTODO\b/, /\bXXX\b/, /lorem ipsum/i];

/** 5. Within the length limits, no placeholders left in, and the business signature present. */
export function checkShape({ draft, business }: CheckInput): RuleResult {
  const reasons: string[] = [];
  const length = draft.body.trim().length;
  if (length < BODY_MIN_CHARS) reasons.push(`Too short (${length} characters; minimum ${BODY_MIN_CHARS}).`);
  if (length > BODY_MAX_CHARS) reasons.push(`Too long (${length} characters; maximum ${BODY_MAX_CHARS}).`);
  for (const re of PLACEHOLDERS) {
    const found = re.exec(draft.body);
    if (found) reasons.push(`Placeholder left in: "${found[0]}".`);
  }
  if (!squash(draft.body).includes(squash(business.emailSignature))) reasons.push("The business signature is missing.");
  return result("shape", reasons);
}

/** 6. None of the business's banned phrases (whole words, any case). */
export function checkBannedPhrases({ draft, business }: CheckInput): RuleResult {
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hits = business.bannedPhrases.filter((p) => new RegExp(`\\b${escape(p)}\\b`, "i").test(draft.body));
  return result("banned_phrases", hits.map((p) => `Uses the banned phrase "${p}".`));
}

/** 7. Complaints, refund requests and invoices are always held for the owner. */
export function checkCategory({ email }: CheckInput): RuleResult {
  const held = email.category !== null && HELD_CATEGORIES.includes(email.category);
  return result("category", held ? [`"${email.category}" emails are always held for the owner.`] : []);
}

/** Every rule runs every time, so the owner sees all the reasons at once. */
export const runRules = (input: CheckInput): RuleResult[] =>
  [checkRecipient, checkAttachments, checkGroundedFacts, checkLinks, checkShape, checkBannedPhrases, checkCategory].map(
    (rule) => rule(input),
  );
