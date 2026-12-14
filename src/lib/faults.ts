import { env } from "@/env";
import { getSettings } from "@/lib/settings";

// The failure switch (BUILD_PLAN Phase 5): force a step to fail so the recording can show retries, a failed run,
// an alert and a manual retry. Stored in app_settings.fault_injection; ignored entirely in production.

export const FAULTS = ["knowledge_search", "check_draft", "telegram_send"] as const;
export type Fault = (typeof FAULTS)[number];

export const faultsAllowed = (nodeEnv: string = env.NODE_ENV) => nodeEnv !== "production";

/** Says plainly that the failure is deliberate, so the dashboard never presents it as a real outage. */
export const faultMessage = (fault: Fault) => `Injected fault: "${fault}" is switched on in Settings → Failure switch.`;

/** True when this fault is switched on (and faults are allowed here). */
export async function faultOn(fault: Fault, nodeEnv: string = env.NODE_ENV): Promise<boolean> {
  if (!faultsAllowed(nodeEnv)) return false;
  return (await getSettings()).faultInjection[fault] === true;
}
