import { and, asc, desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getCurrentBusiness } from "@/lib/business";
import { db } from "@/lib/db/client";
import { conversations, unansweredQuestions } from "@/lib/db/schema";
import { formatDateTime, getDisplayTimezone } from "@/lib/format";
import { setResolved } from "./actions";

export const metadata: Metadata = { title: "Unanswered questions" };

async function QuestionList() {
  await connection();
  const business = await getCurrentBusiness();
  const [rows, timeZone] = await Promise.all([
    db
      .select({ question: unansweredQuestions })
      .from(unansweredQuestions)
      .innerJoin(conversations, eq(conversations.id, unansweredQuestions.conversationId))
      // Eval questions stay out; open questions first.
      .where(and(eq(unansweredQuestions.businessId, business.id), eq(conversations.source, "web")))
      .orderBy(asc(unansweredQuestions.resolved), desc(unansweredQuestions.createdAt))
      .limit(200),
    getDisplayTimezone(),
  ]);

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        No unanswered questions. When the front desk can&apos;t answer from your documents, the question lands here.
      </div>
    );
  }
  return (
    <Table>
      <caption className="sr-only">Questions the front desk couldn&apos;t answer, open first</caption>
      <TableHeader>
        <TableRow>
          <TableHead>Asked</TableHead>
          <TableHead>Question</TableHead>
          <TableHead>Conversation</TableHead>
          <TableHead className="text-right">Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ question: q }) => (
          <TableRow key={q.id}>
            <TableCell className="whitespace-nowrap">{formatDateTime(q.createdAt, timeZone)}</TableCell>
            <TableCell className={q.resolved ? "max-w-96 whitespace-normal text-muted-foreground line-through" : "max-w-96 whitespace-normal font-medium"}>
              {q.question}
            </TableCell>
            <TableCell>
              {q.conversationId && (
                <Link href={`/conversations/${q.conversationId}`} className="underline underline-offset-4">
                  Open
                </Link>
              )}
            </TableCell>
            <TableCell className="text-right">
              <form action={setResolved}>
                <input type="hidden" name="id" value={q.id} />
                <input type="hidden" name="resolved" value={String(!q.resolved)} />
                <Button type="submit" size="sm" variant={q.resolved ? "ghost" : "secondary"}>
                  {q.resolved ? "Reopen" : "Mark resolved"}
                </Button>
              </form>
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
      <h1 className="text-2xl font-semibold tracking-tight">Unanswered questions</h1>
      <p className="text-sm text-muted-foreground">Add the answer to a document on the Knowledge page, then mark the question resolved.</p>
      <Suspense fallback={<Skeleton className="h-64" />}>
        <QuestionList />
      </Suspense>
    </section>
  );
}
