import { notifyRequest, type OkResponse } from "@/lib/contracts/notify";
import { internalRoute } from "@/lib/internal-api";
import { enqueue, QUEUES } from "@/lib/queue";

// Not pausable: messages to the owner must get through while the assistant is paused.
export const POST = internalRoute({ body: notifyRequest }, async ({ body, requestId }) => {
  await enqueue(QUEUES.telegramSend, { kind: "notify", text: body.text, requestId });
  return { status: 202, data: { ok: true } satisfies OkResponse };
});
