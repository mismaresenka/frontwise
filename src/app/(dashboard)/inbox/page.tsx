import { and, desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FilterSelect, pick } from "@/components/filter-select";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/db/client";
import { emailCategory, emailStatus, inboundEmails } from "@/lib/db/schema";
import { formatDateTime, getDisplayTimezone } from "@/lib/format";

export const metadata: Metadata = { title: "Inbox" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

async function InboxView({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const category = pick(emailCategory.enumValues, params.category);
  const status = pick(emailStatus.enumValues, params.status);
  const [rows, timeZone] = await Promise.all([
    db
      .select()
      .from(inboundEmails)
      .where(and(category && eq(inboundEmails.category, category), status && eq(inboundEmails.status, status)))
      .orderBy(desc(inboundEmails.receivedAt))
      // shortcut: newest 50 only, no paging; add cursor paging if the demo inbox grows past that.
      .limit(50),
    getDisplayTimezone(),
  ]);

  return (
    <div className="grid gap-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <FilterSelect name="category" label="Category" allLabel="All categories" value={category} options={emailCategory.enumValues} />
        <FilterSelect name="status" label="Status" allLabel="All statuses" value={status} options={emailStatus.enumValues} />
        <Button type="submit" variant="secondary">
          Filter
        </Button>
        {(category || status) && (
          <Link href="/inbox" className="text-sm underline underline-offset-4">
            Clear filters
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          {category || status ? "No emails match these filters." : "No emails yet. Emails n8n registers will show here."}
        </div>
      ) : (
        <Table>
          <caption className="sr-only">Newest 50 emails</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Received</TableHead>
              <TableHead>From</TableHead>
              <TableHead>Subject</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Urgency</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((email) => (
              <TableRow key={email.id}>
                <TableCell className="whitespace-nowrap">{formatDateTime(email.receivedAt, timeZone)}</TableCell>
                <TableCell className="max-w-48 truncate">{email.fromName ?? email.fromEmail}</TableCell>
                <TableCell className="max-w-72 truncate">
                  <Link href={`/inbox/${email.id}`} className="underline underline-offset-4">
                    {email.subject || "(no subject)"}
                  </Link>
                </TableCell>
                <TableCell>{email.category ?? "—"}</TableCell>
                <TableCell>
                  {email.urgency === "high" ? <Badge variant="destructive">high</Badge> : (email.urgency ?? "—")}
                </TableCell>
                <TableCell>
                  <StatusBadge status={email.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <InboxView searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
