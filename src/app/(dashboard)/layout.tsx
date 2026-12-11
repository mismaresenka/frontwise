import { connection } from "next/server";
import { Suspense } from "react";
import { signOut } from "@/app/(auth)/actions";
import { AppSidebar } from "@/components/app-sidebar";
import { Button } from "@/components/ui/button";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { createClient } from "@/lib/supabase/server";

// Reads the session cookie, so it streams in behind <Suspense> (required with cacheComponents).
async function UserMenu() {
  await connection(); // getClaims checks token expiry against the clock: request time only
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = typeof data?.claims.email === "string" ? data.claims.email : "Signed in";

  return (
    <div className="grid gap-2 px-2">
      <p className="text-sm break-all text-muted-foreground">{email}</p>
      <form action={signOut}>
        <Button type="submit" variant="outline" size="sm" className="w-full">
          Sign out
        </Button>
      </form>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider>
      <AppSidebar
        footer={
          <Suspense fallback={<Skeleton className="mx-2 h-16" />}>
            <UserMenu />
          </Suspense>
        }
      />
      <SidebarInset>
        <header className="flex h-12 items-center border-b px-4">
          <SidebarTrigger aria-label="Toggle sidebar" />
        </header>
        <main className="flex-1 p-6">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
