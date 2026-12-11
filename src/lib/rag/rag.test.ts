import { existsSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db, sql } from "@/lib/db/client";
import { businesses, documentChunks } from "@/lib/db/schema";
import { resetDb } from "@/test/db";
import { fakeEmbedder } from "@/test/fake-embedder";
import { voltlineFitness } from "../../../seed/businesses/voltline-fitness";
import type { Embedder } from "./embed";
import { addDocument, deleteDocument, indexDocument, STORAGE_ROOT, UploadError } from "./ingest";
import { searchKnowledge } from "./search";

const embedder = fakeEmbedder();
const bytes = (text: string) => new TextEncoder().encode(text);
let businessId: string;

beforeEach(async () => {
  ({ businessId } = await resetDb());
});
afterAll(() => sql.end());

const add = (fileName: string, text: string, extra: { superseded?: boolean; businessId?: string } = {}) =>
  addDocument({ businessId: extra.businessId ?? businessId, fileName, bytes: bytes(text), superseded: extra.superseded }, embedder);

describe("ingestion", () => {
  it("indexes a Markdown file into chunks with embeddings", async () => {
    const doc = await add("timetable.md", "# Timetable\n\n## Saturday\n\nTrial classes at 8am and 10am.\n\n## Sunday\n\nYoga at 9am.");
    expect(doc).toMatchObject({ status: "indexed", error: null, title: "timetable", sourceType: "md" });
    const chunks = await db.select().from(documentChunks).where(eq(documentChunks.documentId, doc.id));
    expect(chunks.map((c) => c.headingPath).sort()).toEqual(["Saturday", "Sunday"]);
    expect(chunks.every((c) => c.embedding?.length === 768)).toBe(true);
  });

  it("re-indexing replaces the chunks instead of adding more", async () => {
    const doc = await add("faq.md", "## Parking\n\nFree after 6pm.");
    await indexDocument(doc.id, embedder);
    expect(await db.$count(documentChunks, eq(documentChunks.documentId, doc.id))).toBe(1);
  });

  it("records an embedding failure on the document", async () => {
    const broken: Embedder = { embedDocuments: () => Promise.reject(new Error("Ollama down")), embedQuery: async () => [] };
    const doc = await addDocument({ businessId, fileName: "a.txt", bytes: bytes("hello") }, broken);
    expect(doc).toMatchObject({ status: "failed", error: "Ollama down" });
  });

  it("rejects unsupported and empty files before storing anything", async () => {
    await expect(add("photo.png", "x")).rejects.toThrow(UploadError);
    await expect(add("empty.txt", "")).rejects.toThrow("The file is empty.");
  });

  it("deletes the document, its chunks and its file", async () => {
    const doc = await add("faq.md", "## Towels\n\nBring your own.");
    const file = path.join(STORAGE_ROOT, doc.filePath);
    expect(STORAGE_ROOT).toMatch(/storage[\\/]test$/);
    expect(existsSync(file)).toBe(true);
    await deleteDocument(doc.id);
    expect(existsSync(file)).toBe(false);
    expect(await db.$count(documentChunks)).toBe(0);
  });
});

describe("searchKnowledge", () => {
  it("ranks the matching chunk first and only searches the given business", async () => {
    await add("timetable.md", "## Saturday\n\nTrial classes run at 8am and 10am.\n\n## Weekdays\n\nSpin at 6pm.");
    const [other] = await db
      .insert(businesses)
      .values({ ...voltlineFitness, name: "Other", slug: "other" })
      .returning();
    await add("other.md", "## Saturday\n\nTrial classes are free at Other gym.", { businessId: other!.id });

    const results = await searchKnowledge({ businessId, query: "when are trial classes on Saturday?" }, embedder);
    expect(results[0]).toMatchObject({ heading: "Saturday", documentTitle: "timetable", superseded: false });
    expect(results.every((r) => !r.content.includes("Other gym"))).toBe(true);
    expect(results[0]!.score).toBeGreaterThan(results.at(-1)!.score);
  });

  it("ranks a superseded document below the current one", async () => {
    // The outdated text matches the query *better*, so only the superseded weight can put it second.
    await add("cancellation-2024.md", "## Cancellation\n\nTo cancel your membership give 30 days notice to cancel.", {
      superseded: true,
    });
    await add("cancellation-2026.md", "## Cancellation\n\nGive 14 days notice to cancel your membership.");

    const results = await searchKnowledge({ businessId, query: "how do I cancel my membership notice" }, embedder);
    expect(results.map((r) => r.documentTitle).slice(0, 2)).toEqual(["cancellation-2026", "cancellation-2024"]);
    expect(results[1]!.superseded).toBe(true);
  });

  it("still returns vector matches when no word matches the full-text index", async () => {
    await add("faq.md", "## Towels\n\nBring your own towel.");
    expect(await searchKnowledge({ businessId, query: "?!" }, embedder)).toHaveLength(1);
  });
});
