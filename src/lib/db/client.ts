import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/env";
import * as schema from "./schema";

// `extensions` holds pgvector (Supabase's convention); plain Postgres in tests/CI needs it on the path too.
export const sql = postgres(env.DATABASE_URL, { connection: { search_path: "public, extensions" } });
export const db = drizzle(sql, { schema });
export type Db = typeof db;
