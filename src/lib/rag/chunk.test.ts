import { describe, expect, it } from "vitest";
import { CHUNK_MAX_TOKENS, chunkText } from "./chunk";
import { csvToText, parseCsv, sourceTypeOf } from "./extract";

describe("chunkText", () => {
  it("makes one chunk per heading section, keeping the heading path", () => {
    const chunks = chunkText(
      "# Pricing\n\nIntro.\n\n## Day passes\n\n$15 a day.\n\n### Students\n\n$10.\n\n## Monthly\n\n$59.",
      "Pricing",
    );
    expect(chunks.map((c) => c.headingPath)).toEqual(["", "Day passes", "Day passes › Students", "Monthly"]);
    expect(chunks[2]!.content).toBe("Day passes › Students\n\n$10.");
  });

  it("splits a long section into overlapping pieces under the size limit", () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ${"word ".repeat(120)}`);
    const chunks = chunkText(`## Terms\n\n${paragraphs.join("\n\n")}`, "Membership terms");
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.tokenCount).toBeLessThanOrEqual(CHUNK_MAX_TOKENS);
    // The last paragraph of one piece starts the next.
    const lastOfFirst = chunks[0]!.content.split("\n\n").at(-1)!;
    expect(chunks[1]!.content).toContain(lastOfFirst);
  });

  it("skips empty sections and handles text without headings", () => {
    expect(chunkText("# Empty\n\n# Also empty\n", "x")).toEqual([]);
    expect(chunkText("Just some text.", "Notes")).toEqual([{ content: "Just some text.", headingPath: "", tokenCount: 4 }]);
  });
});

describe("CSV", () => {
  it("parses quotes, escaped quotes, commas and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
    ]);
  });

  it("turns each row into a headed section of column: value lines", () => {
    expect(csvToText("Plan,Price\nMonthly,$59\n,\n", "Pricing")).toBe("# Pricing\n\n## Monthly\n\nPlan: Monthly\nPrice: $59");
  });
});

it("maps file extensions to source types", () => {
  expect([sourceTypeOf("a.PDF"), sourceTypeOf("b.markdown"), sourceTypeOf("c.docx")]).toEqual(["pdf", "md", undefined]);
});

it("turns short numbered PDF lines into headings, but not numbered sentences", async () => {
  const { pdfHeadings } = await import("./extract");
  const text = pdfHeadings("Intro line\n3. Freezing a membership\nYou can freeze for 2 months.\n4. Prices go up by 5.5% yearly.");
  expect(chunkText(text, "Terms").map((c) => c.headingPath)).toEqual(["", "3. Freezing a membership"]);
});
