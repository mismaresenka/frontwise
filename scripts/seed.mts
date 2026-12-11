// Idempotent: safe to run more than once. Usage: pnpm db:seed
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { DEFAULT_FALLBACK_MODELS, DEFAULT_MODELS, type ModelsByJob, RETIRED_DEFAULT_MODELS } from "@/config/models";
import { parseSeedEnv } from "@/env";
import * as schema from "@/lib/db/schema";
import { sql as appSql } from "@/lib/db/client";
import { syncPrompt } from "@/lib/prompts";
import { ollamaEmbedder } from "@/lib/rag/embed";
import { addDocument, indexDocument } from "@/lib/rag/ingest";
import { voltlineFitness } from "../seed/businesses/voltline-fitness";
import { voltlineDocuments } from "../seed/documents/voltline-fitness";

const { appSettings, businesses, documents } = schema;
const env = parseSeedEnv(process.env);
const client = postgres(env.DATABASE_URL, { max: 1, connection: { search_path: "public, extensions" } });
const db = drizzle(client, { schema });
const promptsDir = new URL("../src/lib/ai/prompts/", import.meta.url);

try {
  const [business] = await db
    .insert(businesses)
    .values(voltlineFitness)
    .onConflictDoUpdate({ target: businesses.slug, set: { ...voltlineFitness, updatedAt: new Date() } })
    .returning({ id: businesses.id });
  console.log(`business: ${voltlineFitness.name}`);

  // Never overwrite settings the owner changed in the dashboard.
  const inserted = await db
    .insert(appSettings)
    .values({ dailySendLimit: 20, dailySpendCapUsd: 2, models: DEFAULT_MODELS, fallbackModels: DEFAULT_FALLBACK_MODELS })
    .onConflictDoNothing()
    .returning({ id: appSettings.id });
  console.log(`app_settings: ${inserted.length ? "created" : "already present"}`);
  if (!inserted.length) {
    // New defaults reach existing settings without touching what the owner chose: fill jobs with no
    // model, and replace only values that are a retired default.
    const upgrade = (current: ModelsByJob, defaults: ModelsByJob): ModelsByJob => {
      const next = { ...current };
      for (const [job, model] of Object.entries(defaults) as [keyof ModelsByJob, string][]) {
        if (!next[job] || RETIRED_DEFAULT_MODELS.includes(next[job]!)) next[job] = model;
      }
      return next;
    };
    const [current] = await db.select().from(appSettings);
    const models = upgrade(current!.models, DEFAULT_MODELS);
    const fallbackModels = upgrade(current!.fallbackModels, DEFAULT_FALLBACK_MODELS);
    if (JSON.stringify([models, fallbackModels]) !== JSON.stringify([current!.models, current!.fallbackModels])) {
      await db.update(appSettings).set({ models, fallbackModels });
      console.log("app_settings: model defaults upgraded");
    }
  }

  // Prompts live in Git (src/lib/ai/prompts/*.md); a new version is added only when the text changed.
  const promptFiles = existsSync(promptsDir) ? readdirSync(promptsDir).filter((f) => f.endsWith(".md")) : [];
  for (const file of promptFiles) {
    const name = file.slice(0, -".md".length);
    const { version, changed } = await syncPrompt(db, name, readFileSync(new URL(file, promptsDir), "utf8"));
    console.log(`prompt: ${name} v${version} (${changed ? "updated" : "unchanged"})`);
  }

  // Knowledge documents need Ollama (pnpm dev:up). A document that fails to index is kept as "failed"
  // and retried on the next seed run, so a seed without Ollama still finishes.
  const embedder = ollamaEmbedder();
  const docsDir = new URL("../seed/documents/voltline-fitness/", import.meta.url);
  for (const seedDoc of voltlineDocuments) {
    const [existing] = await db
      .select({ id: documents.id, status: documents.status })
      .from(documents)
      .where(and(eq(documents.businessId, business!.id), eq(documents.title, seedDoc.title)));
    const doc = !existing
      ? await addDocument(
          {
            businessId: business!.id,
            fileName: seedDoc.file,
            bytes: new Uint8Array(readFileSync(new URL(seedDoc.file, docsDir))),
            title: seedDoc.title,
            effectiveDate: seedDoc.effectiveDate,
            superseded: "superseded" in seedDoc && seedDoc.superseded,
          },
          embedder,
        )
      : existing.status === "indexed"
        ? null
        : await indexDocument(existing.id, embedder);
    console.log(`document: ${seedDoc.title} (${doc ? `${doc.status}${doc.error ? `: ${doc.error}` : ""}` : "already indexed"})`);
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
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await client.end();
  await appSql.end();
  // tsx loads src/lib/db/client twice here (once for this ESM script, once for the modules it imports), so
  // the ingestion pool isn't the one closed above and would keep the process alive. A one-shot script can exit.
  process.exit();
}
