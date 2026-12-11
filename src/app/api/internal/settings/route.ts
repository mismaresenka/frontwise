import type { SettingsResponse } from "@/lib/contracts/settings";
import { internalRoute } from "@/lib/internal-api";
import { sentTodayCount } from "@/lib/inbox/approve";
import { getSettings } from "@/lib/settings";

export const GET = internalRoute({}, async () => {
  const [s, sentToday] = await Promise.all([getSettings(), sentTodayCount()]);
  return {
    data: {
      paused: s.assistantPaused,
      dailySendLimit: s.dailySendLimit,
      dailySpendCapUsd: s.dailySpendCapUsd,
      models: s.models,
      fallbackModels: s.fallbackModels,
      sentToday,
      sendLimitReached: sentToday >= s.dailySendLimit,
    } satisfies SettingsResponse,
  };
});
