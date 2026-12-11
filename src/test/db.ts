import { rm } from "node:fs/promises";
import { DEFAULT_FALLBACK_MODELS, DEFAULT_MODELS } from "@/config/models";
import { env } from "@/env";
import { db, sql } from "@/lib/db/client";
import { appSettings, businesses } from "@/lib/db/schema";
import { STORAGE_ROOT } from "@/lib/rag/ingest";
import { voltlineFitness } from "../../seed/businesses/voltline-fitness";

/** Empties every public table and re-adds the demo business and settings. Only ever on a *_test database. */
export async function resetDb() {
  if (!new URL(env.DATABASE_URL).pathname.endsWith("_test")) {
    throw new Error(`resetDb refused: ${new URL(env.DATABASE_URL).pathname} is not a *_test database`);
  }
  const tables = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public'`;
  await rm(STORAGE_ROOT, { recursive: true, force: true });
  await sql.unsafe(`truncate ${tables.map((t) => `public."${t.tablename}"`).join(", ")} cascade`);
  const [business] = await db.insert(businesses).values(voltlineFitness).returning();
  await db.insert(appSettings).values({
    dailySendLimit: 20,
    dailySpendCapUsd: 2,
    models: DEFAULT_MODELS,
    fallbackModels: DEFAULT_FALLBACK_MODELS,
  });
  return { businessId: business!.id };
}

/** A request as n8n would send it. Pass secret: null to omit the header. */
export function internalRequest(
  path: string,
  init: { method?: string; body?: unknown; secret?: string | null; headers?: Record<string, string> } = {},
) {
  const headers = new Headers(init.headers);
  const secret = init.secret === undefined ? env.INTERNAL_API_SECRET : init.secret;
  if (secret !== null) headers.set("x-internal-secret", secret);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://localhost:3000${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export const noParams = { params: Promise.resolve({}) };
