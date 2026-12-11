import { asc, desc, eq, sql as dsql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db } from "@/lib/db/client";
import { inboundEmails, tasks } from "@/lib/db/schema";
import { formatDateTime, getDisplayTimezone } from "@/lib/format";

export const metadata: Metadata = { title: "Tasks" };

async function TaskList() {
  await connection();
  const [rows, timeZone] = await Promise.all([
    db
      .select({ task: tasks, subject: inboundEmails.subject })
      .from(tasks)
      .leftJoin(inboundEmails, eq(inboundEmails.id, tasks.sourceEmailId))
      // Open first, then by due date (no date last), newest first after that.
      .orderBy(desc(dsql`${tasks.status} = 'open'`), asc(dsql`${tasks.dueAt} nulls last`), desc(tasks.createdAt))
      .limit(100),
    getDisplayTimezone(),
  ]);

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        No tasks yet. Tasks n8n creates in Google Tasks are mirrored here.
      </div>
    );
  }
  return (
    <Table>
      <caption className="sr-only">Tasks mirrored from Google Tasks, open first</caption>
      <TableHeader>
        <TableRow>
          <TableHead>Task</TableHead>
          <TableHead>Due</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>From email</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ task, subject }) => (
          <TableRow key={task.id}>
            <TableCell className="max-w-96 whitespace-normal">
              <span className={task.status === "done" ? "text-muted-foreground line-through" : "font-medium"}>{task.title}</span>
              {task.notes && <p className="text-sm text-muted-foreground">{task.notes}</p>}
            </TableCell>
            <TableCell className="whitespace-nowrap">{task.dueAt ? formatDateTime(task.dueAt, timeZone) : "—"}</TableCell>
            <TableCell>
              <Badge variant={task.status === "open" ? "default" : "outline"}>{task.status}</Badge>
            </TableCell>
            <TableCell className="max-w-64 truncate">
              {task.sourceEmailId ? (
                <Link href={`/inbox/${task.sourceEmailId}`} className="underline underline-offset-4">
                  {subject || "(no subject)"}
                </Link>
              ) : (
                "—"
              )}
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
      <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
      <Suspense fallback={<Skeleton className="h-64" />}>
        <TaskList />
      </Suspense>
    </section>
  );
}
