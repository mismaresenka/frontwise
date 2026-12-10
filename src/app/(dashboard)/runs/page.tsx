import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Runs" };

export default function Page() {
  return <EmptyPage title="Runs" description="No runs yet. Every agent and job run will be logged here." />;
}
