/**
 * Rule 3 (BUILD_PLAN §8): every money amount, percentage, date, time, phone number and URL in a draft
 * must appear in the cited chunks or the original email. Facts are extracted with regexes and
 * normalized, so "₱2,499", "P2,499", "PHP 2499" and "2499 pesos" all become "money:2499".
 */

export type Fact = { kind: "money" | "percent" | "date" | "time" | "phone" | "url"; key: string; text: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const amount = (raw: string) => String(Number(raw.replace(/,/g, "")));

type Pattern = { kind: Fact["kind"]; re: RegExp; key: (m: RegExpExecArray) => string | null };

// Order matters: earlier patterns claim their text first, so "₱2,499" isn't also read as a phone number.
const PATTERNS: Pattern[] = [
  {
    kind: "url",
    re: /\b(?:https?:\/\/|www\.)[^\s<>()"']+/gi,
    key: (m) =>
      m[0]
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/^www\./, "")
        .replace(/[.,;:!?)]+$/, "")
        .replace(/\/$/, ""),
  },
  {
    kind: "money",
    re: /(?:₱|\bPHP\s?|\bP(?=\s?\d)|\$|\bUSD\s?)\s?(\d[\d,]*(?:\.\d+)?)|\b(\d[\d,]*(?:\.\d+)?)\s?(?:pesos?|php)\b/gi,
    key: (m) => amount((m[1] ?? m[2])!),
  },
  {
    kind: "percent",
    re: /\b(\d+(?:\.\d+)?)\s?(?:%|percent\b|per cent\b)/gi,
    key: (m) => String(Number(m[1])),
  },
  {
    kind: "time",
    re: /\b(\d{1,2})(?:[:.](\d{2}))?\s?(a\.?m\.?|p\.?m\.?)(?![a-z])|\b([01]?\d|2[0-3]):([0-5]\d)\b/gi,
    key: (m) => {
      if (m[4] !== undefined) return `${Number(m[4])}:${m[5]}`;
      let hour = Number(m[1]);
      if (hour < 1 || hour > 12) return null;
      const pm = m[3]!.toLowerCase().startsWith("p");
      if (pm && hour !== 12) hour += 12;
      if (!pm && hour === 12) hour = 0;
      return `${hour}:${m[2] ?? "00"}`;
    },
  },
  {
    kind: "date",
    re: new RegExp(
      `\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MONTH}\\b|\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`,
      "gi",
    ),
    // Month and day only: years are often left out of a reply ("1 September" vs "1 September 2026").
    key: (m) =>
      m[1] ? `${Number(m[2])}-${Number(m[3])}` : m[4] ? `${month(m[5]!)}-${Number(m[4])}` : `${month(m[6]!)}-${Number(m[7])}`,
  },
  {
    kind: "phone",
    re: /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d[\d\s.-]{6,}\d/g,
    key: (m) => {
      const digits = m[0].replace(/\D/g, "");
      return digits.length >= 7 ? digits : null;
    },
  },
];

/** Every fact in the text, each counted once by its normalized key. */
export function extractFacts(text: string): Fact[] {
  const facts = new Map<string, Fact>();
  let rest = text;
  for (const { kind, re, key } of PATTERNS) {
    rest = rest.replace(re, (...args) => {
      const groups = args.slice(0, -2) as string[];
      const match = Object.assign(groups, { index: 0, input: rest }) as unknown as RegExpExecArray;
      const k = key(match);
      if (k !== null && k !== "NaN") facts.set(`${kind}:${k}`, { kind, key: `${kind}:${k}`, text: groups[0]!.trim() });
      return " ".repeat(groups[0]!.length); // blank it out so later patterns don't read it again
    });
  }
  return [...facts.values()];
}

/** Facts in the draft that no source mentions. */
export function ungroundedFacts(draft: string, sources: string[]): Fact[] {
  const known = new Set(sources.flatMap((s) => extractFacts(s).map((f) => f.key)));
  return extractFacts(draft).filter((f) => !known.has(f.key));
}
