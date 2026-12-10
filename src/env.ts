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
