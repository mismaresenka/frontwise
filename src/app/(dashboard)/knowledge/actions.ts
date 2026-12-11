"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentBusiness } from "@/lib/business";
import { db } from "@/lib/db/client";
import { documents } from "@/lib/db/schema";
import { EmbeddingsError, ollamaEmbedder } from "@/lib/rag/embed";
import { addDocument, deleteDocument, indexDocument, UploadError } from "@/lib/rag/ingest";
import { type SearchResult, searchKnowledge } from "@/lib/rag/search";
import { requireOwner } from "@/lib/supabase/server";

export type FormState = { ok?: boolean; message?: string };

const uploadForm = z.object({
  title: z.string().trim().max(200),
  effectiveDate: z.union([z.literal(""), z.iso.date("Use a valid date")]),
  superseded: z.boolean(),
});

export async function uploadDocument(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireOwner();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a file to upload." };
  const parsed = uploadForm.safeParse({
    title: formData.get("title") ?? "",
    effectiveDate: formData.get("effectiveDate") ?? "",
    superseded: formData.get("superseded") === "on",
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the form." };

  const business = await getCurrentBusiness();
  try {
    const doc = await addDocument(
      {
        businessId: business.id,
        fileName: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
        title: parsed.data.title,
        effectiveDate: parsed.data.effectiveDate || null,
        superseded: parsed.data.superseded,
      },
      ollamaEmbedder(),
    );
    revalidatePath("/knowledge");
    return doc.status === "indexed"
      ? { ok: true, message: `"${doc.title}" was uploaded and indexed.` }
      : { ok: false, message: `"${doc.title}" was saved but indexing failed: ${doc.error}` };
  } catch (err) {
    if (err instanceof UploadError) return { ok: false, message: err.message };
    throw err;
  }
}

/** The document id comes from a hidden field; it must belong to the current business. */
async function ownedDocumentId(formData: FormData) {
  await requireOwner();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return null;
  const business = await getCurrentBusiness();
  const [doc] = await db
    .select({ id: documents.id, superseded: documents.superseded })
    .from(documents)
    .where(and(eq(documents.id, id.data), eq(documents.businessId, business.id)));
  return doc ?? null;
}

export async function reindexDocument(formData: FormData): Promise<void> {
  const doc = await ownedDocumentId(formData);
  if (!doc) return;
  await indexDocument(doc.id, ollamaEmbedder()); // a failure is saved on the document and shown in the list
  revalidatePath("/knowledge");
}

export async function toggleSuperseded(formData: FormData): Promise<void> {
  const doc = await ownedDocumentId(formData);
  if (!doc) return;
  await db.update(documents).set({ superseded: !doc.superseded }).where(eq(documents.id, doc.id));
  revalidatePath("/knowledge");
}

export async function removeDocument(formData: FormData): Promise<void> {
  const doc = await ownedDocumentId(formData);
  if (!doc) return;
  await deleteDocument(doc.id);
  revalidatePath("/knowledge");
}

export type SearchState = { query?: string; results?: SearchResult[]; message?: string };

export async function testSearch(_prev: SearchState, formData: FormData): Promise<SearchState> {
  await requireOwner();
  const query = String(formData.get("query") ?? "").trim();
  if (!query) return { message: "Type a question to search for." };
  const business = await getCurrentBusiness();
  try {
    const results = await searchKnowledge({ businessId: business.id, query, limit: 8 }, ollamaEmbedder());
    return { query, results, message: results.length ? undefined : "No matching chunks." };
  } catch (err) {
    if (err instanceof EmbeddingsError) return { query, message: err.message };
    throw err;
  }
}
