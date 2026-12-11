import { db } from "@/lib/db/client";
import { businesses } from "@/lib/db/schema";

// shortcut: one demo business, so the dashboard works on the first one; use the selected business once Phase 9 adds the switcher.
export async function getCurrentBusiness() {
  const [business] = await db.select().from(businesses).limit(1);
  if (!business) throw new Error("No business found: run `pnpm db:seed`");
  return business;
}
