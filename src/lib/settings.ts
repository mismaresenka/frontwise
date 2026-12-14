import { db } from "@/lib/db/client";
import { appSettings } from "@/lib/db/schema";

export type AppSettings = typeof appSettings.$inferSelect;

/** The single app_settings row, created by `pnpm db:seed`. */
export async function getSettings(): Promise<AppSettings> {
  const [row] = await db.select().from(appSettings).limit(1);
  if (!row) throw new Error("app_settings is empty: run `pnpm db:seed`");
  return row;
}

export async function updateSettings(
  values: Partial<Pick<AppSettings, "assistantPaused" | "dailySendLimit" | "dailySpendCapUsd" | "models" | "fallbackModels" | "faultInjection">>,
): Promise<AppSettings> {
  const [row] = await db.update(appSettings).set(values).returning();
  if (!row) throw new Error("app_settings is empty: run `pnpm db:seed`");
  return row;
}
