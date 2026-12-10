import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Overview" };

export default function Page() {
  return <EmptyPage title="Overview" description="Today's emails, approvals, failures and spend will show here." />;
}
