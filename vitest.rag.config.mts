import { defineConfig } from "vitest/config";
import base from "./vitest.config.mjs";

// `pnpm test:rag`: retrieval quality against the real local Ollama (not in CI, which has no Ollama).
// Uses the same frontwise_test database as `pnpm test`.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ["evals/**/*.test.ts"],
    testTimeout: 180_000,
    hookTimeout: 600_000,
    env: { ...base.test?.env, EMBEDDINGS_BASE_URL: process.env.EMBEDDINGS_BASE_URL ?? "http://127.0.0.1:11434" },
  },
});
