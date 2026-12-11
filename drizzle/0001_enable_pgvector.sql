-- pgvector for document_chunks.embedding. Supabase keeps extensions in the `extensions` schema;
-- creating the schema here makes the same migration work on plain Postgres (tests and CI),
-- where connections add `extensions` to the search_path.
CREATE SCHEMA IF NOT EXISTS extensions;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
