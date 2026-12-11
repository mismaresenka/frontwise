import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { env } from "@/env";
import { db } from "@/lib/db/client";
import { documentChunks, documents } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { chunkText } from "./chunk";
import type { Embedder } from "./embed";
import { extractText, sourceTypeOf } from "./extract";

export type Document = typeof documents.$inferSelect;

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// Gitignored; `pnpm demo:reset` (Phase 9) wipes and reseeds it. Paths in documents.file_path are relative to it.
// Tests get their own folder, emptied by resetDb(), so they never leave files among the dev documents.
export const STORAGE_ROOT = path.join(process.cwd(), "storage", ...(env.NODE_ENV === "test" ? ["test"] : []));

export class UploadError extends Error {}

/** Saves an uploaded file and indexes it. Indexing failures are recorded on the document, not thrown. */
export async function addDocument(
  input: {
    businessId: string;
    fileName: string;
    bytes: Uint8Array;
    title?: string;
    effectiveDate?: string | null;
    superseded?: boolean;
  },
  embedder: Embedder,
): Promise<Document> {
  const sourceType = sourceTypeOf(input.fileName);
  if (!sourceType) throw new UploadError("Use a PDF, Markdown, text or CSV file.");
  if (input.bytes.byteLength === 0) throw new UploadError("The file is empty.");
  if (input.bytes.byteLength > MAX_UPLOAD_BYTES) throw new UploadError("The file is larger than 10 MB.");

  const id = crypto.randomUUID();
  const filePath = `documents/${input.businessId}/${id}.${sourceType}`;
  const absolute = path.join(STORAGE_ROOT, filePath);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, input.bytes);

  const title = input.title?.trim() || input.fileName.replace(/\.[^.]+$/, "");
  await db.insert(documents).values({
    id,
    businessId: input.businessId,
    title,
    sourceType,
    filePath,
    effectiveDate: input.effectiveDate ?? null,
    superseded: input.superseded ?? false,
  });
  return indexDocument(id, embedder);
}

/**
 * (Re)builds a document's chunks: extract → chunk → embed → replace the old chunks in one transaction.
 * shortcut: runs inline in the request (fine for small files); move to a worker job if uploads get large.
 */
export async function indexDocument(id: string, embedder: Embedder): Promise<Document> {
  const [doc] = await db.select().from(documents).where(eq(documents.id, id));
  if (!doc) throw new Error(`document ${id} not found`);
  try {
    const bytes = new Uint8Array(await readFile(path.join(STORAGE_ROOT, doc.filePath)));
    const chunks = chunkText(await extractText(bytes, doc.sourceType, doc.title), doc.title);
    if (chunks.length === 0) throw new Error("No text found in the file.");
    // The title goes into what is embedded, so "cancellation policy" also matches a chunk headed "Notice period".
    const embeddings = await embedder.embedDocuments(chunks.map((c) => `${doc.title}\n${c.content}`));

    return await db.transaction(async (tx) => {
      await tx.delete(documentChunks).where(eq(documentChunks.documentId, id));
      await tx.insert(documentChunks).values(
        chunks.map((chunk, i) => ({
          documentId: id,
          businessId: doc.businessId,
          chunkIndex: i,
          content: chunk.content,
          headingPath: chunk.headingPath,
          tokenCount: chunk.tokenCount,
          embedding: embeddings[i]!,
        })),
      );
      const [updated] = await tx
        .update(documents)
        .set({ status: "indexed", error: null })
        .where(eq(documents.id, id))
        .returning();
      return updated!;
    });
  } catch (err) {
    logger.warn({ err, documentId: id }, "indexing failed");
    const error = err instanceof Error ? err.message : String(err);
    const [failed] = await db
      .update(documents)
      .set({ status: "failed", error })
      .where(eq(documents.id, id))
      .returning();
    return failed!;
  }
}

/** Deletes the document, its chunks (cascade) and its file. */
export async function deleteDocument(id: string): Promise<void> {
  const [doc] = await db.delete(documents).where(eq(documents.id, id)).returning();
  if (doc) await rm(path.join(STORAGE_ROOT, doc.filePath), { force: true });
}
