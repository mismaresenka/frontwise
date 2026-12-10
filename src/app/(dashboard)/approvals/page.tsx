import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Approvals" };

export default function Page() {
  return <EmptyPage title="Approvals" description="No drafts are waiting for approval." />;
}
