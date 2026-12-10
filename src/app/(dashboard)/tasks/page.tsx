import type { Metadata } from "next";
import { EmptyPage } from "@/components/empty-page";

export const metadata: Metadata = { title: "Tasks" };

export default function Page() {
  return <EmptyPage title="Tasks" description="No tasks yet. Tasks created from emails will show here." />;
}
