import type { z } from "zod";
import { type idResponse, mirrorEventRequest } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { calendarEvents } from "@/lib/db/schema";
import { resolveBusiness } from "@/lib/inbox/mirror";
import { internalRoute } from "@/lib/internal-api";

// Mirrors a Google Calendar event n8n created. Upsert on googleEventId.
export const POST = internalRoute({ body: mirrorEventRequest }, async ({ body }) => {
  const businessId = await resolveBusiness(body.businessSlug, body.sourceEmailId);
  const values = {
    businessId,
    googleEventId: body.googleEventId,
    title: body.title,
    startsAt: new Date(body.startsAt),
    endsAt: new Date(body.endsAt),
    sourceEmailId: body.sourceEmailId ?? null,
  };
  const [row] = await db
    .insert(calendarEvents)
    .values(values)
    .onConflictDoUpdate({ target: calendarEvents.googleEventId, set: { ...values, updatedAt: new Date() } })
    .returning({ id: calendarEvents.id });
  return { data: { id: row!.id } satisfies z.infer<typeof idResponse> };
});
