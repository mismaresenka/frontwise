import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import type { TestProject } from "vitest/node";

/** Creates the test database (DATABASE_URL from vitest.config.mts) if needed and applies every migration. */
export default async function setup(project: TestProject) {
  const TEST_DATABASE_URL = project.config.env.DATABASE_URL;
  if (!TEST_DATABASE_URL) throw new Error("vitest.config.mts must set test.env.DATABASE_URL");
  const url = new URL(TEST_DATABASE_URL);
  const name = url.pathname.slice(1);
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";

  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  try {
    const existing = await admin`select 1 from pg_database where datname = ${name}`;
    if (existing.length === 0) await admin.unsafe(`create database "${name}"`);
  } catch (err) {
    throw new Error(
      `Integration tests need Postgres at ${adminUrl.host} (run \`pnpm supabase start\`): ${String(err)}`,
    );
  } finally {
    await admin.end();
  }

  const client = postgres(TEST_DATABASE_URL, {
    max: 1,
    onnotice: () => {},
    connection: { search_path: "public, extensions" },
  });
  try {
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  } finally {
    await client.end();
  }
}
