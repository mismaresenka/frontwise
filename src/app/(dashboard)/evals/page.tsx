import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Evals" };

export default function Page() {
  return <EmptyPage title="Evals" description="No eval runs yet. Test-set scores and model comparisons will show here." />;
}
