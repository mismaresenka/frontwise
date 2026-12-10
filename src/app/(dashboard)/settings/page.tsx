import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return <EmptyPage title="Settings" description="The pause switch, limits and model per job will be set here." />;
}
