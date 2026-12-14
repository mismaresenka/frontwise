"use server";

import { revalidatePath } from "next/cache";
import { parseSettingsForm } from "@/lib/contracts/settings";
import { FAULTS, faultsAllowed } from "@/lib/faults";
import { updateSettings } from "@/lib/settings";
import { requireOwner } from "@/lib/supabase/server";

export type SettingsState = {
  status?: "saved" | "invalid";
  errors?: Record<string, string>;
  /** What the owner typed, so a failed save doesn't wipe the form. */
  values?: Record<string, string>;
};

export async function saveSettings(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  await requireOwner();
  const parsed = parseSettingsForm(formData);
  if (!parsed.ok) {
    const values = Object.fromEntries([...formData.entries()].map(([k, v]) => [k, String(v)]));
    return { status: "invalid", errors: parsed.errors, values };
  }
  await updateSettings(parsed.data);
  revalidatePath("/", "layout");
  return { status: "saved" };
}

export type FaultsState = { status?: "saved" | "unavailable" };

/** The failure switch: a checkbox per fault. Refused in production, where faults are ignored anyway. */
export async function saveFaults(_prev: FaultsState, formData: FormData): Promise<FaultsState> {
  await requireOwner();
  if (!faultsAllowed()) return { status: "unavailable" };
  const faultInjection = Object.fromEntries(FAULTS.map((fault) => [fault, formData.get(fault) === "on"]));
  await updateSettings({ faultInjection });
  revalidatePath("/settings");
  return { status: "saved" };
}
