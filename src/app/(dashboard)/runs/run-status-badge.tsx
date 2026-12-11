import { Badge } from "@/components/ui/badge";
import type { Run } from "@/lib/runs";

const variants: Record<Run["status"], React.ComponentProps<typeof Badge>["variant"]> = {
  started: "outline",
  succeeded: "secondary",
  failed: "destructive",
  skipped: "outline",
};

// The label carries the meaning; colour only reinforces it.
export function RunStatusBadge({ status }: { status: Run["status"] }) {
  return <Badge variant={variants[status]}>{status}</Badge>;
}
