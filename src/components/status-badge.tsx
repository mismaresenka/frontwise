import { Badge } from "@/components/ui/badge";

// Emails and drafts share these words; the label carries the meaning, colour only reinforces it.
const variants: Record<string, React.ComponentProps<typeof Badge>["variant"]> = {
  held: "destructive",
  failed: "destructive",
  rejected: "destructive",
  awaiting_approval: "default",
  approved: "secondary",
  sent: "secondary",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={variants[status] ?? "outline"}>{status.replaceAll("_", " ")}</Badge>;
}
