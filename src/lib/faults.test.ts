import type { Api } from "grammy";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as checkDraft } from "@/app/api/internal/tools/check-draft/route";
import { POST as knowledgeSearch } from "@/app/api/internal/tools/knowledge-search/route";
import { sql } from "@/lib/db/client";
import { updateSettings } from "@/lib/settings";
import { internalRequest, noParams, resetDb } from "@/test/db";
import { handleTelegramSend } from "@/worker/jobs/telegram-send";
import { faultOn } from "./faults";

beforeEach(resetDb);
afterAll(() => sql.end());

describe("faultOn", () => {
  it("is off by default, on once switched on, and always off in production", async () => {
    expect(await faultOn("check_draft")).toBe(false);
    await updateSettings({ faultInjection: { check_draft: true } });
    expect(await faultOn("check_draft")).toBe(true);
    expect(await faultOn("knowledge_search")).toBe(false);
    expect(await faultOn("check_draft", "production")).toBe(false);
  });
});

describe("injected faults", () => {
  it("makes knowledge-search and check-draft answer 503 injected_fault before doing any work", async () => {
    await updateSettings({ faultInjection: { knowledge_search: true, check_draft: true } });

    const search = await knowledgeSearch(
      internalRequest("/api/internal/tools/knowledge-search", { body: { businessSlug: "voltline-fitness", query: "trial" } }),
      noParams,
    );
    expect(search.status).toBe(503);
    expect(await search.json()).toMatchObject({ error: { code: "injected_fault", message: expect.stringContaining("Injected fault") } });

    const check = await checkDraft(
      internalRequest("/api/internal/tools/check-draft", {
        body: { emailId: crypto.randomUUID(), body: "Hi", to: ["ana@example.test"], model: "x-ai/grok-4.3" },
      }),
      noParams,
    );
    expect(check.status).toBe(503);
    expect(await check.json()).toMatchObject({ error: { code: "injected_fault" } });
  });

  it("makes telegram.send throw without calling Telegram", async () => {
    await updateSettings({ faultInjection: { telegram_send: true } });
    const calls: string[] = [];
    const api = { sendMessage: async () => calls.push("sendMessage") } as unknown as Api;

    await expect(handleTelegramSend({ kind: "notify", text: "Morning!" }, { api, ownerChatId: "1" })).rejects.toThrow(
      /Injected fault: "telegram_send"/,
    );
    expect(calls).toEqual([]);
  });
});
