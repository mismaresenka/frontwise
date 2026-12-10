import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Knowledge" };

export default function Page() {
  return <EmptyPage title="Knowledge" description="No documents yet. Uploaded documents and search will show here." />;
}
