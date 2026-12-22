import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

/**
 * Runs before every page request:
 * 1. Refreshes the Supabase session (rotating cookies) so Server Components
 *    always see a valid access token.
 * 2. Optimistic route guard: signed-out visitors to app pages are sent to
 *    sign-in, signed-in visitors to auth pages go to Home.
 *
 * This is not the authorization layer. Every route handler, server action and
 * page still resolves the user via getSessionUser() and scopes its queries.
 */

const PROTECTED_PREFIXES = [
  "/home",
  "/inbox",
  "/calendar",
  "/meetings",
  "/memory",
  "/people",
  "/settings",
  "/onboarding",
];
// Guests join meetings by link; authorization happens in /api/meetings/join.
const PUBLIC_EXCEPTIONS = ["/meetings/join/"];
const AUTH_PAGES = ["/sign-in", "/sign-up"];

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

function matches(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export async function proxy(request: NextRequest) {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookieOptions: COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) {
          response.cookies.set(name, value, { ...options, ...COOKIE_OPTIONS });
        }
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  const isProtected =
    PROTECTED_PREFIXES.some((p) => matches(pathname, p)) &&
    !PUBLIC_EXCEPTIONS.some((p) => pathname.startsWith(p));

  if (isProtected && !signedIn) {
    const target = request.nextUrl.clone();
    target.pathname = "/sign-in";
    target.search = `?next=${encodeURIComponent(pathname + search)}`;
    return withCookies(NextResponse.redirect(target), response);
  }

  if (signedIn && AUTH_PAGES.some((p) => matches(pathname, p))) {
    const target = request.nextUrl.clone();
    target.pathname = "/home";
    target.search = "";
    return withCookies(NextResponse.redirect(target), response);
  }

  return response;
}

/** Carries refreshed auth cookies onto a redirect response. */
function withCookies(redirect: NextResponse, from: NextResponse) {
  for (const cookie of from.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

export const config = {
  // Pages only: skip static assets, images and API routes (APIs authorize themselves).
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:png|jpg|jpeg|svg|gif|webp|ico)$).*)"],
};
