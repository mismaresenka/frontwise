"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentBusiness } from "@/lib/business";
import { db } from "@/lib/db/client";
import { unansweredQuestions } from "@/lib/db/schema";
import { requireOwner } from "@/lib/supabase/server";

/** Marks a question resolved (the owner added the answer to the knowledge base), or reopens it. */
export async function setResolved(formData: FormData): Promise<void> {
  await requireOwner();
  const id = z.uuid().safeParse(formData.get("id"));
  if (!id.success) return;
  const business = await getCurrentBusiness();
  await db
    .update(unansweredQuestions)
    .set({ resolved: formData.get("resolved") === "true" })
    .where(and(eq(unansweredQuestions.id, id.data), eq(unansweredQuestions.businessId, business.id)));
  revalidatePath("/unanswered");
}
