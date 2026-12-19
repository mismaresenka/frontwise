import { and, count, desc, eq, sql as dsql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getCurrentBusiness } from "@/lib/business";
import { db } from "@/lib/db/client";
import { calendarEvents, conversations, messages } from "@/lib/db/schema";
import { formatDateTime, getDisplayTimezone } from "@/lib/format";
import { STATUS_VARIANT } from "./status";

export const metadata: Metadata = { title: "Conversations" };

async function ConversationList() {
  await connection();
  const business = await getCurrentBusiness();
  const [rows, timeZone] = await Promise.all([
    // shortcut: newest 100 only, no paging; add paging when real traffic arrives.
    db
      .select({
        conversation: conversations,
        messageCount: count(messages.id),
        flagged: dsql<number>`count(*) filter (where (${messages.checkResult}->>'passed')::boolean is false)`.mapWith(Number),
        bookedFor: dsql<Date | null>`(select min(${calendarEvents.startsAt}) from ${calendarEvents} where ${calendarEvents.conversationId} = ${conversations.id})`.mapWith(
          (v: string | null) => (v ? new Date(v) : null),
        ),
      })
      .from(conversations)
      .leftJoin(messages, eq(messages.conversationId, conversations.id))
      // Eval conversations (pnpm eval:frontdesk) stay out of the owner's pages.
      .where(and(eq(conversations.businessId, business.id), eq(conversations.source, "web")))
      .groupBy(conversations.id)
      .orderBy(desc(conversations.createdAt))
      .limit(100),
    getDisplayTimezone(),
  ]);

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        No chats yet. Visitors chat at{" "}
        <Link href={`/b/${business.slug}/chat`} className="underline underline-offset-4">
          /b/{business.slug}/chat
        </Link>
        .
      </div>
    );
  }
  return (
    <Table>
      <caption className="sr-only">Front desk conversations, newest first</caption>
      <TableHeader>
        <TableRow>
          <TableHead>Started</TableHead>
          <TableHead>Visitor</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Trial booked</TableHead>
          <TableHead className="text-right">Messages</TableHead>
          <TableHead className="text-right">Flagged replies</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ conversation: c, messageCount, flagged, bookedFor }) => (
          <TableRow key={c.id}>
            <TableCell className="whitespace-nowrap">
              <Link href={`/conversations/${c.id}`} className="underline underline-offset-4">
                {formatDateTime(c.createdAt, timeZone)}
              </Link>
            </TableCell>
            <TableCell className="max-w-64 truncate">{c.visitorName || c.visitorEmail ? `${c.visitorName ?? ""} ${c.visitorEmail ? `<${c.visitorEmail}>` : ""}` : "Anonymous"}</TableCell>
            <TableCell>
              <Badge variant={STATUS_VARIANT[c.status]}>{c.status}</Badge>
            </TableCell>
            <TableCell className="whitespace-nowrap">{bookedFor ? formatDateTime(bookedFor, timeZone) : "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{messageCount}</TableCell>
            <TableCell className={flagged > 0 ? "text-right font-medium text-destructive tabular-nums" : "text-right tabular-nums"}>{flagged}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default function Page() {
  return (
    <section className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Conversations</h1>
      <p className="text-sm text-muted-foreground">
        Front desk chats. A flagged reply failed a check after it was shown (a fact not in the documents, a link or a banned phrase).
      </p>
      <Suspense fallback={<Skeleton className="h-64" />}>
        <ConversationList />
      </Suspense>
    </section>
  );
}
