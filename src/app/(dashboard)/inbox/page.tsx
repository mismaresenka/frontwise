import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Inbox" };

export default function Page() {
  return <EmptyPage title="Inbox" description="No emails yet. Sorted emails and their drafts will show here." />;
}
