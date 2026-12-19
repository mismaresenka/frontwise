import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/env";

// Refreshes the Supabase session cookie and keeps signed-out visitors on /login.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // getClaims verifies the JWT; don't trust getSession() on the server.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);
  const onLogin = request.nextUrl.pathname === "/login";

  if (signedIn === onLogin) {
    const redirect = NextResponse.redirect(new URL(signedIn ? "/" : "/login", request.url));
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    return redirect;
  }
  return response;
}

export const config = {
  // api/internal and api/llm are authenticated by the shared secret (src/lib/internal-api.ts), not the owner session.
  // b/ (the front desk pages) and api/chat are public: visitors never log in.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/internal/|api/llm/|api/chat|b/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
