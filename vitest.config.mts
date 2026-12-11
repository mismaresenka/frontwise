import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests use their own database on the local Supabase Postgres (CI: a service container on
// the same port), so dev data is never touched. resetDb() refuses any database not ending in _test.
const TEST_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54322/frontwise_test";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    globalSetup: ["./src/test/global-setup.ts"],
    // Integration tests share one database, so test files run one at a time.
    fileParallelism: false,
    // Fake, non-secret values so modules that import src/env.ts can load in tests.
    env: {
      NODE_ENV: "test",
      APP_BASE_URL: "http://localhost:3000",
      DATABASE_URL: TEST_DATABASE_URL,
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
      INTERNAL_API_SECRET: "test-internal-secret-0123456789abcdef",
      N8N_WEBHOOK_SECRET: "test-n8n-secret-0123",
      // Tests never reach OpenRouter or Ollama: msw answers these hosts.
      OPENROUTER_API_KEY: "test-openrouter-key",
      OPENROUTER_BASE_URL: "http://openrouter.test/api/v1",
      EMBEDDINGS_BASE_URL: "http://ollama.test:11434",
    },
  },
});
