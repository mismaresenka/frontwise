import { describe, expect, it } from "vitest";
import { parseAppEnv, parseSeedEnv } from "./env";

const valid = {
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  INTERNAL_API_SECRET: "x".repeat(32),
  N8N_WEBHOOK_SECRET: "y".repeat(16),
};

describe("env", () => {
  it("accepts a complete environment and defaults NODE_ENV", () => {
    expect(parseAppEnv(valid).NODE_ENV).toBe("development");
  });

  it("names every missing or invalid variable", () => {
    const run = () => parseAppEnv({ ...valid, DATABASE_URL: undefined, APP_BASE_URL: "not a url" });
    expect(run).toThrow(/DATABASE_URL/);
    expect(run).toThrow(/APP_BASE_URL/);
  });

  it("rejects a short internal API secret and an invalid n8n URL", () => {
    expect(() => parseAppEnv({ ...valid, INTERNAL_API_SECRET: "short" })).toThrow(/INTERNAL_API_SECRET/);
    expect(() => parseAppEnv({ ...valid, N8N_BASE_URL: "n8n" })).toThrow(/N8N_BASE_URL/);
  });

  it("defaults the embeddings settings and pins the dimension to the column size", () => {
    expect(parseAppEnv(valid)).toMatchObject({ EMBEDDINGS_MODEL: "nomic-embed-text", EMBEDDINGS_DIM: 768 });
    expect(parseAppEnv({ ...valid, EMBEDDINGS_DIM: "768" }).EMBEDDINGS_DIM).toBe(768);
    expect(() => parseAppEnv({ ...valid, EMBEDDINGS_DIM: "1024" })).toThrow(/EMBEDDINGS_DIM/);
  });

  it("takes the Telegram variables as a pair and checks their shape", () => {
    const token = "123456789:AAH" + "x".repeat(32);
    expect(parseAppEnv({ ...valid, TELEGRAM_BOT_TOKEN: token, TELEGRAM_OWNER_CHAT_ID: "987654321" })).toMatchObject({
      TELEGRAM_OWNER_CHAT_ID: "987654321",
    });
    expect(() => parseAppEnv({ ...valid, TELEGRAM_BOT_TOKEN: token })).toThrow(/TELEGRAM_OWNER_CHAT_ID/);
    expect(() => parseAppEnv({ ...valid, TELEGRAM_BOT_TOKEN: "replace-me", TELEGRAM_OWNER_CHAT_ID: "1" })).toThrow(/TELEGRAM_BOT_TOKEN/);
    expect(() => parseAppEnv({ ...valid, TELEGRAM_BOT_TOKEN: token, TELEGRAM_OWNER_CHAT_ID: "@me" })).toThrow(/numeric/);
  });

  it("rejects an unknown container engine", () => {
    expect(() => parseAppEnv({ ...valid, CONTAINER_ENGINE: "lxc" })).toThrow(/CONTAINER_ENGINE/);
  });

  it("requires owner credentials only for the seed", () => {
    expect(() => parseSeedEnv(valid)).toThrow(/OWNER_EMAIL/);
    expect(() => parseSeedEnv({ ...valid, OWNER_EMAIL: "owner@voltlinefitness.test", OWNER_PASSWORD: "short" })).toThrow(
      /OWNER_PASSWORD/,
    );
  });
});
