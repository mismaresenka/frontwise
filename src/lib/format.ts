import { db } from "@/lib/db/client";
import { businesses } from "@/lib/db/schema";

// shortcut: one demo business, so its timezone is the display timezone; use the selected business once Phase 9 adds the switcher.
export async function getDisplayTimezone(): Promise<string> {
  const [business] = await db.select({ timezone: businesses.timezone }).from(businesses).limit(1);
  return business?.timezone ?? "UTC";
}

export const formatDateTime = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "medium", timeZone }).format(date);

export const formatUsd = (value: number | null) =>
  value === null ? "—" : `$${value.toFixed(value !== 0 && value < 0.01 ? 4 : 2)}`;

export const formatNumber = (value: number | null) => (value === null ? "—" : value.toLocaleString("en-PH"));
