// Idempotent: safe to run more than once. Usage: pnpm db:seed
import { createClient } from "@supabase/supabase-js";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { DEFAULT_MODELS } from "@/config/models";
import { parseSeedEnv } from "@/env";
import { appSettings, businesses } from "@/lib/db/schema";
import { voltlineFitness } from "../seed/businesses/voltline-fitness";

const env = parseSeedEnv(process.env);
const client = postgres(env.DATABASE_URL, { max: 1 });
const db = drizzle(client);

try {
  await db
    .insert(businesses)
    .values(voltlineFitness)
    .onConflictDoUpdate({ target: businesses.slug, set: { ...voltlineFitness, updatedAt: new Date() } });
  console.log(`business: ${voltlineFitness.name}`);

  // Never overwrite settings the owner changed in the dashboard.
  const inserted = await db
    .insert(appSettings)
    .values({ dailySendLimit: 20, dailySpendCapUsd: 2, models: DEFAULT_MODELS })
    .onConflictDoNothing()
    .returning({ id: appSettings.id });
  console.log(`app_settings: ${inserted.length ? "created" : "already present"}`);

  const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await supabase.auth.admin.createUser({
    email: env.OWNER_EMAIL,
    password: env.OWNER_PASSWORD,
    email_confirm: true,
  });
  if (error && error.code !== "email_exists") throw error;
  console.log(`owner: ${env.OWNER_EMAIL} (${error ? "already exists" : "created"})`);
} finally {
  await client.end();
}
