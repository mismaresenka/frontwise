import { eq } from "drizzle-orm";
import type { OkResponse } from "@/lib/contracts/notify";
import { updateFollowUpRequest } from "@/lib/contracts/inbox";
import { db } from "@/lib/db/client";
import { sentMessages } from "@/lib/db/schema";
import { ApiError, internalRoute, uuidParam } from "@/lib/internal-api";

// W6 marks a follow-up replied, task_created or cancelled.
export const PATCH = internalRoute({ body: updateFollowUpRequest }, async ({ body, params }) => {
  const id = uuidParam(params.id, "follow_up");
  const [row] = await db
    .update(sentMessages)
    .set({ followUpStatus: body.status })
    .where(eq(sentMessages.id, id))
    .returning({ id: sentMessages.id });
  if (!row) throw new ApiError(404, "unknown_follow_up", `No follow-up with id "${id}".`);
  return { data: { ok: true } satisfies OkResponse };
});
