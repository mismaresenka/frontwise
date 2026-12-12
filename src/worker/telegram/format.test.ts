import { describe, expect, it } from "vitest";
import { approvalMessage, escapeHtml, parseCallback, TELEGRAM_MAX, truncate } from "./format";

const view = {
  fromName: "Ana",
  fromEmail: "ana@example.com",
  subject: "Hi",
  summary: null,
  draftBody: "Hello",
  version: 1,
};

describe("format", () => {
  it("escapes the three HTML characters Telegram treats as markup", () => {
    expect(escapeHtml(`<a href="x">Tom & Jerry</a>`)).toBe(`&lt;a href="x"&gt;Tom &amp; Jerry&lt;/a&gt;`);
  });

  it("truncates with a marker and leaves short text alone", () => {
    expect(truncate("hello", 10)).toBe("hello");
    expect(truncate("hello world", 6)).toBe("hello…");
  });

  it("fits a huge draft, even one that grows when escaped, into one message", () => {
    const text = approvalMessage({ ...view, draftBody: "&<>".repeat(5000) }, "approve");
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_MAX);
    expect(text).toContain("truncated; full draft in the dashboard");
    expect(text).toContain("Approved");
    expect(text).not.toMatch(/&(?!amp;|lt;|gt;)/); // the cut never splits an entity
  });

  it("parses only well-formed button data", () => {
    const id = "6f1c2a8e-9a43-4c43-9f0e-2a7d3c1b5e10";
    expect(parseCallback(`ap:${id}`)).toEqual({
      action: "approve",
      approvalId: id,
    });
    expect(parseCallback(`ed:${id}`)).toEqual({
      action: "edit",
      approvalId: id,
    });
    expect(parseCallback(`xx:${id}`)).toBeNull();
    expect(parseCallback("ap:not-a-uuid")).toBeNull();
  });
});
