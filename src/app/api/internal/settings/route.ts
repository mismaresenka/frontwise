import type { SettingsResponse } from "@/lib/contracts/settings";
import { internalRoute } from "@/lib/internal-api";
import { getSettings } from "@/lib/settings";

export const GET = internalRoute({}, async () => {
  const s = await getSettings();
  return {
    data: {
      paused: s.assistantPaused,
      dailySendLimit: s.dailySendLimit,
      dailySpendCapUsd: s.dailySpendCapUsd,
      models: s.models,
      fallbackModels: s.fallbackModels,
    } satisfies SettingsResponse,
  };
});
