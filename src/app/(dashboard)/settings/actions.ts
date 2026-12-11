"use server";

import { revalidatePath } from "next/cache";
import { parseSettingsForm } from "@/lib/contracts/settings";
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
