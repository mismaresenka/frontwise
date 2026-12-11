import type { z } from "zod";
import { type idResponse, mirrorTaskRequest } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { tasks } from "@/lib/db/schema";
import { resolveBusiness } from "@/lib/inbox/mirror";
import { internalRoute } from "@/lib/internal-api";

// Mirrors a Google Task n8n created or changed. Upsert on googleTaskId, so retries and updates are safe.
export const POST = internalRoute({ body: mirrorTaskRequest }, async ({ body }) => {
  const businessId = await resolveBusiness(body.businessSlug, body.sourceEmailId);
  const values = {
    businessId,
    googleTaskId: body.googleTaskId,
    title: body.title,
    notes: body.notes ?? null,
    dueAt: body.dueAt ? new Date(body.dueAt) : null,
    status: body.status,
    sourceEmailId: body.sourceEmailId ?? null,
  };
  const [row] = await db
    .insert(tasks)
    .values(values)
    .onConflictDoUpdate({ target: tasks.googleTaskId, set: { ...values, updatedAt: new Date() } })
    .returning({ id: tasks.id });
  return { data: { id: row!.id } satisfies z.infer<typeof idResponse> };
});
