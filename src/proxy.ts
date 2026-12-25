import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { authCookie, SESSION_ONLY_COOKIE } from "@/lib/auth-cookies";
import { contentSecurityPolicy } from "@/lib/content-security";
import { readOnboarding } from "@/lib/onboarding";

/**
 * Runs before every page request:
 * 1. Refreshes the Supabase session (rotating cookies) so Server Components
 *    always see a valid access token.
 * 2. Optimistic route guard: signed-out visitors to app pages are sent to
 *    sign-in. The sign-in and sign-up pages themselves send signed-in people
 *    on: only they can tell a live session from one that was ended elsewhere
 *    and whose token hasn't run out. Deciding it here made the two bounce
 *    each other forever.
 * 3. People who never set up their account are sent to the setup first.
 * 4. Says what the page may load and run (lib/content-security.ts).
 *
 * This is not the authorization layer. Every route handler, server action and
 * page still resolves the user via getSessionUser() and scopes its queries.
 */

const PROTECTED_PREFIXES = [
  "/home",
  "/inbox",
  "/communicate",
  "/calendar",
  "/meetings",
  "/memory",
  "/people",
  "/settings",
  "/onboarding",
];
// Guests join meetings by link; authorization happens in /api/meetings/join.
const PUBLIC_EXCEPTIONS = ["/meetings/join/"];

/**
 * Pages made for each request, whose scripts can carry a number used once.
 * A page built ahead would lose its scripts here: check the list `next build`
 * prints (ƒ, not ○) before adding one.
 */
const NONCE_PREFIXES = [...PROTECTED_PREFIXES, "/meet", "/guest", "/invite", "/connect", "/book", "/rsvp"];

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
  const { pathname, search } = request.nextUrl;
  const nonce = NONCE_PREFIXES.some((p) => matches(pathname, p)) ? btoa(crypto.randomUUID()) : null;
  const policy = contentSecurityPolicy({
    nonce,
    embeddable: matches(pathname, "/book") && pathname !== "/book/manage",
    env: { supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, livekitUrl: process.env.LIVEKIT_URL, development: process.env.NODE_ENV === "development" },
  });
  /** Goes on to the page. Next reads the number from the request and puts it on its scripts. */
  const proceed = () => {
    const headers = new Headers(request.headers);
    headers.set("Content-Security-Policy", policy);
    const next = NextResponse.next({ request: { headers } });
    next.headers.set("Content-Security-Policy", policy);
    return next;
  };

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return proceed();

  let response = proceed();
  const browser = request.headers.get("user-agent")?.slice(0, 300);
  const supabase = createServerClient(url, key, {
    ...(browser ? { global: { headers: { "User-Agent": browser } } } : {}),
    cookieOptions: COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet) {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = proceed();
        const sessionOnly = request.cookies.get(SESSION_ONLY_COOKIE)?.value === "1";
        for (const { name, value, options } of toSet) {
          response.cookies.set(name, value, authCookie({ ...options, ...COOKIE_OPTIONS }, sessionOnly));
        }
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  const isProtected =
    PROTECTED_PREFIXES.some((p) => matches(pathname, p)) &&
    !PUBLIC_EXCEPTIONS.some((p) => pathname.startsWith(p));

  if (isProtected && !signedIn) {
    const target = request.nextUrl.clone();
    target.pathname = "/sign-in";
    target.search = `?next=${encodeURIComponent(pathname + search)}`;
    return withCookies(NextResponse.redirect(target), response);
  }

  if (isProtected && !matches(pathname, "/onboarding") && setupPending(data?.claims?.user_metadata)) {
    // The token can be an hour behind. Asked only while it says "pending", so it costs nobody else a wait.
    const { data: now } = await supabase.auth.getUser();
    if (now.user && !setupPending(now.user.user_metadata)) await supabase.auth.refreshSession();
    else {
      const target = request.nextUrl.clone();
      target.pathname = "/onboarding";
      target.search = "";
      return withCookies(NextResponse.redirect(target), response);
    }
  }

  return response;
}

/** "Finish later" is an answer; never having answered is not. */
function setupPending(metadata: unknown): boolean {
  return readOnboarding((metadata as { onboarding?: unknown } | null | undefined)?.onboarding).status === "pending";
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
