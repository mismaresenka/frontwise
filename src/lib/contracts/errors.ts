import { z } from "zod";

/** Every non-2xx response from /api/internal/* except 423 (see paused). */
export const errorBody = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
  requestId: z.string(),
});
export type ErrorBody = z.infer<typeof errorBody>;

/** 423 response when the assistant is paused (BUILD_PLAN §6). n8n stops the run. */
export const pausedBody = z.object({ paused: z.literal(true) }).loose();
export type PausedBody = z.infer<typeof pausedBody>;
