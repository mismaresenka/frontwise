import { desc, eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { prompts } from "@/lib/db/schema";

export type Prompt = { name: string; version: number; body: string };

export async function getLatestPrompt(db: Db, name: string): Promise<Prompt | null> {
  const [row] = await db
    .select({ name: prompts.name, version: prompts.version, body: prompts.body })
    .from(prompts)
    .where(eq(prompts.name, name))
    .orderBy(desc(prompts.version))
    .limit(1);
  return row ?? null;
}

/** Adds a new version only when the text changed, so prompts live in Git and versions bump themselves. */
export async function syncPrompt(db: Db, name: string, body: string): Promise<{ version: number; changed: boolean }> {
  const latest = await getLatestPrompt(db, name);
  if (latest?.body === body) return { version: latest.version, changed: false };
  const version = (latest?.version ?? 0) + 1;
  await db.insert(prompts).values({ name, version, body });
  return { version, changed: true };
}
