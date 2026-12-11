// Idempotent: safe to run more than once. Usage: pnpm db:seed
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { DEFAULT_FALLBACK_MODELS, DEFAULT_MODELS } from "@/config/models";
import { parseSeedEnv } from "@/env";
import * as schema from "@/lib/db/schema";
import { syncPrompt } from "@/lib/prompts";
import { voltlineFitness } from "../seed/businesses/voltline-fitness";

const { appSettings, businesses } = schema;
const env = parseSeedEnv(process.env);
const client = postgres(env.DATABASE_URL, { max: 1, connection: { search_path: "public, extensions" } });
const db = drizzle(client, { schema });
const promptsDir = new URL("../src/lib/ai/prompts/", import.meta.url);

try {
  await db
    .insert(businesses)
    .values(voltlineFitness)
    .onConflictDoUpdate({ target: businesses.slug, set: { ...voltlineFitness, updatedAt: new Date() } });
  console.log(`business: ${voltlineFitness.name}`);

  // Never overwrite settings the owner changed in the dashboard.
  const inserted = await db
    .insert(appSettings)
    .values({ dailySendLimit: 20, dailySpendCapUsd: 2, models: DEFAULT_MODELS, fallbackModels: DEFAULT_FALLBACK_MODELS })
    .onConflictDoNothing()
    .returning({ id: appSettings.id });
  console.log(`app_settings: ${inserted.length ? "created" : "already present"}`);

  // Prompts live in Git (src/lib/ai/prompts/*.md); a new version is added only when the text changed.
  const promptFiles = existsSync(promptsDir) ? readdirSync(promptsDir).filter((f) => f.endsWith(".md")) : [];
  for (const file of promptFiles) {
    const name = file.slice(0, -".md".length);
    const { version, changed } = await syncPrompt(db, name, readFileSync(new URL(file, promptsDir), "utf8"));
    console.log(`prompt: ${name} v${version} (${changed ? "updated" : "unchanged"})`);
  }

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
