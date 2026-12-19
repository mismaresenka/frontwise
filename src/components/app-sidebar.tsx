"use client";

import {
  BookOpen,
  CheckCircle2,
  CircleQuestionMark,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  ListChecks,
  ListTree,
  MessagesSquare,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

const nav = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/inbox", label: "Inbox", icon: Inbox },
  { href: "/approvals", label: "Approvals", icon: CheckCircle2 },
  { href: "/tasks", label: "Tasks", icon: ListChecks },
  { href: "/conversations", label: "Conversations", icon: MessagesSquare },
  { href: "/unanswered", label: "Unanswered", icon: CircleQuestionMark },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
  { href: "/runs", label: "Runs", icon: ListTree },
  { href: "/evals", label: "Evals", icon: FlaskConical },
  { href: "/settings", label: "Settings", icon: Settings },
];

function NavMenu({ pathname }: { pathname: string | null }) {
  return (
    <SidebarMenu>
      {nav.map(({ href, label, icon: Icon }) => {
        const active = pathname !== null && (href === "/" ? pathname === "/" : pathname.startsWith(href));
        return (
          <SidebarMenuItem key={href}>
            <SidebarMenuButton asChild isActive={active}>
              <Link href={href} aria-current={active ? "page" : undefined}>
                <Icon aria-hidden="true" />
                <span>{label}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

function ActiveNavMenu() {
  return <NavMenu pathname={usePathname()} />;
}

export function AppSidebar({ footer }: { footer: ReactNode }) {
  return (
    <Sidebar>
      <SidebarHeader>
        <Link href="/" className="px-2 py-1.5 text-lg font-semibold tracking-tight">
          Frontwise
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            {/* The path is only known per request on dynamic routes: the static shell shows the menu unhighlighted. */}
            <Suspense fallback={<NavMenu pathname={null} />}>
              <ActiveNavMenu />
            </Suspense>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>{footer}</SidebarFooter>
    </Sidebar>
  );
}
