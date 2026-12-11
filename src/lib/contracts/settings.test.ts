import { describe, expect, it } from "vitest";
import { parseSettingsForm } from "./settings";

const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};

describe("parseSettingsForm", () => {
  it("parses a valid form; empty models are left unset", () => {
    const result = parseSettingsForm(
      form({
        assistantPaused: "on",
        dailySendLimit: "25",
        dailySpendCapUsd: "3.5",
        "model.inbox_agent": " x-ai/grok-4.3 ",
        "model.revise": "",
        "fallback.inbox_agent": "google/gemini-3.7-flash",
      }),
    );
    expect(result).toEqual({
      ok: true,
      data: {
        assistantPaused: true,
        dailySendLimit: 25,
        dailySpendCapUsd: 3.5,
        models: { inbox_agent: "x-ai/grok-4.3" },
        fallbackModels: { inbox_agent: "google/gemini-3.7-flash" },
      },
    });
  });

  it("treats a missing checkbox as not paused", () => {
    const result = parseSettingsForm(form({ dailySendLimit: "1", dailySpendCapUsd: "0" }));
    expect(result.ok && result.data.assistantPaused).toBe(false);
  });

  it("keys errors by field, including each model", () => {
    const result = parseSettingsForm(
      form({ dailySendLimit: "", dailySpendCapUsd: "-1", "model.briefing": "grok" }),
    );
    expect(result).toEqual({
      ok: false,
      errors: {
        dailySendLimit: "Required",
        dailySpendCapUsd: expect.any(String),
        "model.briefing": "Use the provider/model form, e.g. x-ai/grok-4.3",
      },
    });
  });

  it("keys a bad fallback model by its own field", () => {
    const result = parseSettingsForm(form({ dailySendLimit: "1", dailySpendCapUsd: "1", "fallback.revise": "gemini" }));
    expect(result).toEqual({ ok: false, errors: { "fallback.revise": "Use the provider/model form, e.g. x-ai/grok-4.3" } });
  });

  it("rejects a fractional send limit", () => {
    const result = parseSettingsForm(form({ dailySendLimit: "2.5", dailySpendCapUsd: "1" }));
    expect(result).toEqual({ ok: false, errors: { dailySendLimit: "Use a whole number" } });
  });
});
