import { z } from "zod";

const appSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_BASE_URL: z.url(),
  // Read by scripts/compose.mjs, not the app; listed here so every variable lives in one place.
  CONTAINER_ENGINE: z.enum(["docker", "podman"]).optional(),
  DATABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  // n8n -> Next.js: required on every /api/internal/* request (x-internal-secret).
  INTERNAL_API_SECRET: z.string().min(32, "must be at least 32 characters"),
  // Next.js/worker -> n8n. Unset N8N_BASE_URL means n8n isn't running yet: webhook calls are mocked.
  N8N_BASE_URL: z.url().optional(),
  N8N_WEBHOOK_SECRET: z.string().min(16, "must be at least 16 characters"),
  // AI through OpenRouter. Unset key: AI calls fail with a clear "not configured" error (nothing else needs it).
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  OPENROUTER_BASE_URL: z.url().default("https://openrouter.ai/api/v1"),
  // Local embeddings (Ollama). From the host: http://127.0.0.1:11434; inside Compose: http://ollama:11434.
  EMBEDDINGS_BASE_URL: z.url().default("http://127.0.0.1:11434"),
  EMBEDDINGS_MODEL: z.string().min(1).default("nomic-embed-text"),
  // Must match the vector(768) column in document_chunks.
  EMBEDDINGS_DIM: z.coerce.number().pipe(z.literal(768, "must be 768 (the document_chunks.embedding column size)")).default(768),
});

// Only the seed script needs these, so the app doesn't require them at runtime.
const seedSchema = appSchema.extend({
  OWNER_EMAIL: z.email(),
  OWNER_PASSWORD: z.string().min(8, "must be at least 8 characters"),
});

function parse<T extends z.ZodType>(schema: T, source: Record<string, string | undefined>): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(
      `Invalid environment variables (check .env against .env.example):\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

export const parseAppEnv = (source: Record<string, string | undefined>) => parse(appSchema, source);
export const parseSeedEnv = (source: Record<string, string | undefined>) => parse(seedSchema, source);

export const env = parseAppEnv(process.env);
