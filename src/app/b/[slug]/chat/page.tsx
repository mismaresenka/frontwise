import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { db } from "@/lib/db/client";
import { businesses } from "@/lib/db/schema";
import { getSettings } from "@/lib/settings";
import { Chat, Offline } from "./chat";

type Params = Promise<{ slug: string }>;

// shortcut: a fixed tab title; read the business name into it once Phase 9 adds more businesses.
export const metadata: Metadata = { title: { absolute: "Chat with us" } };

async function FrontDesk({ params }: { params: Params }) {
  await connection();
  const [business] = await db.select().from(businesses).where(eq(businesses.slug, (await params).slug));
  if (!business) notFound();
  const paused = (await getSettings()).assistantPaused;
  const contactEmail = business.settings.contactEmail ?? null;

  return (
    <>
      <header className="grid gap-2">
        {/* shortcut: only Voltline Fitness has a wordmark; give each business its own brand assets in Phase 9. */}
        {business.slug === "voltline-fitness" ? (
          // eslint-disable-next-line @next/next/no-img-element -- a static SVG wordmark needs no optimisation
          <img src="/brand/voltline-wordmark.svg" alt={business.name} width={240} height={37} />
        ) : (
          <h1 className="text-2xl font-bold">{business.name}</h1>
        )}
        <p className="text-sm text-[#F4F4F2]/70">Ask us anything: opening hours, prices, classes or a free trial.</p>
      </header>
      {paused ? <Offline contactEmail={contactEmail} /> : <Chat slug={business.slug} businessName={business.name} contactEmail={contactEmail} />}
    </>
  );
}

// The public front desk (BUILD_PLAN Phase 6), styled as the business's own page (§2.1): Ink and Slate
// surfaces, Volt lime buttons with Ink text, never lime text on a light background.
export default function Page({ params }: { params: Params }) {
  return (
    <main className="min-h-screen bg-[#0E0F12] text-[#F4F4F2]">
      <div className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-4 py-8">
        <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-[#2A2D34]" aria-label="Loading the chat" />}>
          <FrontDesk params={params} />
        </Suspense>
      </div>
    </main>
  );
}
