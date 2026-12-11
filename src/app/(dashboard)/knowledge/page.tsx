import { count, desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getCurrentBusiness } from "@/lib/business";
import { db } from "@/lib/db/client";
import { documentChunks, documents } from "@/lib/db/schema";
import { formatDateTime } from "@/lib/format";
import { reindexDocument, removeDocument, toggleSuperseded } from "./actions";
import { SearchBox } from "./search-box";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Knowledge" };

const statusVariant = { pending: "outline", indexed: "secondary", failed: "destructive" } as const;

async function DocumentList() {
  await connection();
  const business = await getCurrentBusiness();
  const rows = await db
    .select({
      id: documents.id,
      title: documents.title,
      sourceType: documents.sourceType,
      status: documents.status,
      error: documents.error,
      effectiveDate: documents.effectiveDate,
      superseded: documents.superseded,
      updatedAt: documents.updatedAt,
      chunks: count(documentChunks.id),
    })
    .from(documents)
    .leftJoin(documentChunks, eq(documentChunks.documentId, documents.id))
    .where(eq(documents.businessId, business.id))
    .groupBy(documents.id)
    .orderBy(desc(documents.createdAt));

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        No documents yet. Upload one above, or run <code>pnpm db:seed</code> for the Voltline Fitness documents.
      </div>
    );
  }

  return (
    <Table>
      <caption className="sr-only">Documents for {business.name}</caption>
      <TableHeader>
        <TableRow>
          <TableHead>Title</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Effective</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Chunks</TableHead>
          <TableHead>Updated</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((doc) => (
          <TableRow key={doc.id}>
            <TableCell className="max-w-64 whitespace-normal">
              <span className="font-medium">{doc.title}</span>
              {doc.superseded && (
                <Badge variant="outline" className="ml-2">
                  outdated
                </Badge>
              )}
            </TableCell>
            <TableCell>{doc.sourceType}</TableCell>
            <TableCell>{doc.effectiveDate ?? "—"}</TableCell>
            <TableCell className="max-w-72 whitespace-normal">
              <Badge variant={statusVariant[doc.status]}>{doc.status}</Badge>
              {doc.error && <p className="mt-1 text-sm text-destructive">{doc.error}</p>}
            </TableCell>
            <TableCell className="text-right tabular-nums">{doc.chunks}</TableCell>
            <TableCell>{formatDateTime(doc.updatedAt, business.timezone)}</TableCell>
            <TableCell>
              <div className="flex flex-wrap justify-end gap-2">
                <form action={reindexDocument}>
                  <input type="hidden" name="id" value={doc.id} />
                  <Button type="submit" variant="outline" size="sm" aria-label={`Re-index ${doc.title}`}>
                    Re-index
                  </Button>
                </form>
                <form action={toggleSuperseded}>
                  <input type="hidden" name="id" value={doc.id} />
                  <Button type="submit" variant="outline" size="sm" aria-label={`${doc.superseded ? "Mark as current" : "Mark as outdated"}: ${doc.title}`}>
                    {doc.superseded ? "Mark current" : "Mark outdated"}
                  </Button>
                </form>
                {/* A second click to confirm, without JavaScript. */}
                <details className="relative">
                  <summary className="cursor-pointer list-none rounded-md border px-3 py-1.5 text-sm">
                    Delete<span className="sr-only"> {doc.title}</span>
                  </summary>
                  <form action={removeDocument} className="absolute right-0 z-10 mt-1 w-56 rounded-md border bg-background p-3 shadow-md">
                    <input type="hidden" name="id" value={doc.id} />
                    <p className="mb-2 text-sm">Delete the document, its chunks and its file?</p>
                    <Button type="submit" variant="destructive" size="sm">
                      Delete for good
                    </Button>
                  </form>
                </details>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default function Page() {
  return (
    <section className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Knowledge</h1>
      <UploadForm />
      <SearchBox />
      <div className="grid gap-3">
        <h2 className="text-lg font-semibold">Documents</h2>
        <Suspense fallback={<Skeleton className="h-48" />}>
          <DocumentList />
        </Suspense>
      </div>
    </section>
  );
}
