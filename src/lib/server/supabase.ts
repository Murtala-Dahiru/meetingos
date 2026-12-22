import "server-only";
import { cookies } from "next/headers";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase clients for server code only.
 *
 * - `createServerSupabase()` acts as the signed-in user. Auth cookies are
 *   HttpOnly: the browser never reads the session tokens, every auth call goes
 *   through our route handlers. (If a browser Realtime channel later needs a
 *   user token, it will be minted server-side and short-lived.)
 * - `createAdminSupabase()` uses the secret key and bypasses RLS. Use it only
 *   for administrative auth operations (provisioning the demo identity, test
 *   fixtures, background jobs) — never to read data on a user's behalf.
 */

export const AUTH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

export function supabaseUrl(): string {
  return process.env.SUPABASE_URL ?? requireEnv("NEXT_PUBLIC_SUPABASE_URL");
}

export function supabasePublishableKey(): string {
  return process.env.SUPABASE_PUBLISHABLE_KEY ?? requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
}

export function supabaseConfigured(): boolean {
  return Boolean(
    (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      (process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
  );
}

export async function createServerSupabase(): Promise<SupabaseClient> {
  const store = await cookies();
  return createServerClient(supabaseUrl(), supabasePublishableKey(), {
    cookieOptions: AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll() {
        return store.getAll();
      },
      setAll(toSet) {
        try {
          for (const { name, value, options } of toSet) {
            store.set(name, value, { ...options, ...AUTH_COOKIE_OPTIONS });
          }
        } catch {
          // Server Components cannot write cookies; the proxy refreshes them.
        }
      },
    },
  });
}

let admin: SupabaseClient | null = null;

export function createAdminSupabase(): SupabaseClient {
  if (!admin) {
    admin = createClient(supabaseUrl(), requireEnv("SUPABASE_SECRET_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return admin;
}
