import { extractText as extractPdfText } from "unpdf";

export type SourceType = "pdf" | "md" | "txt" | "csv";

export const SOURCE_TYPES: Record<string, SourceType> = { pdf: "pdf", md: "md", markdown: "md", txt: "txt", csv: "csv" };

/** File extension → source type, or undefined when the type isn't supported. */
export const sourceTypeOf = (fileName: string): SourceType | undefined =>
  SOURCE_TYPES[fileName.split(".").pop()?.toLowerCase() ?? ""];

/** Plain text (Markdown headings kept) from an uploaded file. */
export async function extractText(bytes: Uint8Array, type: SourceType, title: string): Promise<string> {
  if (type === "pdf") {
    const { text } = await extractPdfText(bytes, { mergePages: true });
    return pdfHeadings(String(text));
  }
  const text = new TextDecoder().decode(bytes).replace(/^﻿/, "");
  return type === "csv" ? csvToText(text, title) : text;
}

/** PDFs lose their heading styles: a short numbered line ("3. Freezing a membership") becomes a heading. */
export const pdfHeadings = (text: string) =>
  text.replace(/^(\d{1,2}(?:\.\d{1,2})*\.?\s+[A-Z][^\n.]{0,60})$/gm, "\n## $1\n");

/** Each CSV row becomes "column: value" lines under its own heading, so a row is findable on its own. */
export function csvToText(csv: string, title: string): string {
  const [header, ...rows] = parseCsv(csv);
  if (!header) return "";
  const sections = rows
    .filter((row) => row.some((cell) => cell.trim()))
    .map((row) => {
      const lines = header.map((col, i) => `${col.trim()}: ${(row[i] ?? "").trim()}`);
      return `## ${(row[0] ?? "").trim()}\n\n${lines.join("\n")}`;
    });
  return `# ${title}\n\n${sections.join("\n\n")}`;
}

/** RFC 4180 CSV: quoted fields, "" escapes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const endRow = () => {
    row.push(field);
    rows.push(row);
    row = [];
    field = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else field += ch;
  }
  if (field || row.length) endRow();
  return rows;
}
