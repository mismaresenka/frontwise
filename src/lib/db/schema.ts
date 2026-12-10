import { sql } from "drizzle-orm";
import { boolean, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { ModelsByJob } from "@/config/models";

const id = uuid("id").primaryKey().defaultRandom();
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

export type BusinessSettings = {
  bannedPhrases: string[];
  allowedLinkDomains: string[];
  followUpDays: number;
};

// RLS is on with no policies: Supabase's Data API (anon/authenticated roles) sees nothing.
// The app connects as `postgres` through DATABASE_URL, which bypasses RLS.
export const businesses = pgTable("businesses", {
  id,
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  industry: text("industry").notNull(),
  timezone: text("timezone").notNull(),
  emailSignature: text("email_signature").notNull(),
  settings: jsonb("settings").$type<BusinessSettings>().notNull(),
  ...timestamps,
}).enableRLS();

export const appSettings = pgTable(
  "app_settings",
  {
    id,
    assistantPaused: boolean("assistant_paused").notNull().default(false),
    dailySendLimit: integer("daily_send_limit").notNull(),
    dailySpendCapUsd: numeric("daily_spend_cap_usd", { precision: 10, scale: 2, mode: "number" }).notNull(),
    models: jsonb("models").$type<ModelsByJob>().notNull(),
    faultInjection: jsonb("fault_injection").$type<Record<string, boolean>>().notNull().default({}),
    ...timestamps,
  },
  // A unique index on a constant allows at most one row.
  () => [uniqueIndex("app_settings_singleton").on(sql`(true)`)],
).enableRLS();
