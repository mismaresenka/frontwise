import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getSettings } from "@/lib/settings";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Settings" };

async function CurrentSettings() {
  await connection(); // read at request time, never at build
  const { assistantPaused, dailySendLimit, dailySpendCapUsd, models, fallbackModels } = await getSettings();
  return <SettingsForm initial={{ assistantPaused, dailySendLimit, dailySpendCapUsd, models, fallbackModels }} />;
}

export default function Page() {
  return (
    <section className="grid max-w-2xl gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <Suspense fallback={<Skeleton className="h-[36rem]" />}>
        <CurrentSettings />
      </Suspense>
    </section>
  );
}
