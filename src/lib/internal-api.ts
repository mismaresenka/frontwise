import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ErrorBody } from "@/lib/contracts/errors";
import { env } from "@/env";
import { logger } from "@/lib/logger";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

// Hash both sides so the comparison is constant-time regardless of length.
const digest = (value: string) => createHash("sha256").update(value).digest();
export function secretMatches(given: string | null, expected: string): boolean {
  return given !== null && timingSafeEqual(digest(given), digest(expected));
}

function parseOr400<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError(400, "invalid_request", "Request failed validation.", z.flattenError(result.error));
  }
  return result.data;
}

type Ctx<TBody, TQuery> = {
  body: TBody;
  query: TQuery;
  params: Record<string, string>;
  requestId: string;
};

/**
 * Every /api/internal/* handler goes through this: shared-secret check (401), zod validation (400),
 * request id (x-request-id in and out) and one error format: { error: { code, message, details? }, requestId }.
 */
export function internalRoute<TBody = undefined, TQuery = undefined>(
  schemas: { body?: z.ZodType<TBody>; query?: z.ZodType<TQuery> },
  handler: (ctx: Ctx<TBody, TQuery>) => Promise<{ status?: number; data: unknown }>,
) {
  return async (request: Request, context: { params: Promise<Record<string, string>> }) => {
    const requestId = request.headers.get("x-request-id")?.slice(0, 128) || crypto.randomUUID();
    const reply = (status: number, data: unknown) =>
      Response.json(data, { status, headers: { "x-request-id": requestId } });

    try {
      if (!secretMatches(request.headers.get("x-internal-secret"), env.INTERNAL_API_SECRET)) {
        throw new ApiError(401, "unauthorized", "Missing or wrong x-internal-secret header.");
      }
      let body = undefined as TBody;
      if (schemas.body) {
        const raw: unknown = await request.json().catch(() => {
          throw new ApiError(400, "invalid_json", "Request body must be JSON.");
        });
        body = parseOr400(schemas.body, raw);
      }
      const query = schemas.query
        ? parseOr400(schemas.query, Object.fromEntries(new URL(request.url).searchParams))
        : (undefined as TQuery);

      const { status = 200, data } = await handler({ body, query, params: await context.params, requestId });
      return reply(status, data);
    } catch (err) {
      if (err instanceof ApiError) {
        const body: ErrorBody = { error: { code: err.code, message: err.message, details: err.details }, requestId };
        return reply(err.status, body);
      }
      logger.error({ err, requestId, url: request.url }, "internal route failed");
      const body: ErrorBody = { error: { code: "internal", message: "Unexpected server error." }, requestId };
      return reply(500, body);
    }
  };
}

/** A uuid from the path, or 404 (a malformed id can't name an existing row). */
export function uuidParam(value: string | undefined, what: string): string {
  if (!value || !z.uuid().safeParse(value).success) throw new ApiError(404, `unknown_${what}`, `No ${what} with id "${value}".`);
  return value;
}

/** 423 while the assistant is paused (BUILD_PLAN §6): n8n stops the run. */
export const pausedReply = (extra: Record<string, unknown> = {}) => ({ status: 423, data: { paused: true, ...extra } });
