export type Chunk = { content: string; headingPath: string; tokenCount: number };

// shortcut: tokens estimated at ~4 characters each (no tokenizer); swap in a real tokenizer if chunk sizes must be exact.
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export const CHUNK_MAX_TOKENS = 800;
const CHUNK_TARGET_TOKENS = 600;

/**
 * Splits Markdown-ish text by heading. Each section becomes one chunk (its heading path kept, e.g.
 * "Pricing › Day passes"); a section over CHUNK_MAX_TOKENS is split by paragraph into ~600-token
 * pieces that overlap by one paragraph. Text without headings is split the same way.
 */
export function chunkText(text: string, title: string): Chunk[] {
  const sections: { path: string[]; lines: string[] }[] = [];
  const stack: { level: number; text: string }[] = [];
  let current = { path: [] as string[], lines: [] as string[] };

  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      sections.push(current);
      const level = heading[1]!.length;
      while (stack.length && stack.at(-1)!.level >= level) stack.pop();
      stack.push({ level, text: heading[2]! });
      current = { path: stack.map((h) => h.text), lines: [] };
    } else current.lines.push(line);
  }
  sections.push(current);

  return sections.flatMap(({ path, lines }) => {
    const body = lines.join("\n").trim();
    if (!body) return [];
    // A top-level heading that just repeats the document title adds nothing to the path.
    const trimmed = path[0]?.toLowerCase() === title.toLowerCase() ? path.slice(1) : path;
    const headingPath = trimmed.join(" › ");
    const prefix = headingPath ? `${headingPath}\n\n` : "";
    return splitBody(body).map((piece) => {
      const content = prefix + piece;
      return { content, headingPath, tokenCount: estimateTokens(content) };
    });
  });
}

function splitBody(body: string): string[] {
  if (estimateTokens(body) <= CHUNK_MAX_TOKENS) return [body];
  const paragraphs = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const pieces: string[] = [];
  let piece: string[] = [];
  for (const paragraph of paragraphs) {
    if (piece.length && estimateTokens([...piece, paragraph].join("\n\n")) > CHUNK_TARGET_TOKENS) {
      pieces.push(piece.join("\n\n"));
      piece = [piece.at(-1)!]; // one paragraph of overlap keeps context across the cut
    }
    piece.push(paragraph);
  }
  if (piece.length) pieces.push(piece.join("\n\n"));
  return pieces;
}
