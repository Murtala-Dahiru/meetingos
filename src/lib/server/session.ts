import { cache } from "react";
import { confirmationRequired } from "@/lib/server/address-proof";
import { prisma } from "@/lib/server/db";
import { createServerSupabase, supabaseConfigured } from "@/lib/server/supabase";

/**
 * Sessions are owned by Supabase Auth.
 *
 * The browser holds Supabase's access/refresh tokens in HttpOnly cookies
 * (see lib/server/supabase.ts); `src/proxy.ts` refreshes them on navigation.
 * Every server entry point resolves the caller through `getSessionUser()`,
 * which verifies the JWT signature (getClaims → JWKS) — an unverified cookie
 * is never trusted.
 *
 * The application `User` row has the same id as `auth.users.id` and is
 * provisioned on the first verified session. Whether its address counts as
 * proved is decided in lib/server/address-proof.ts.
 */

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerifiedAt: Date | null;
}

export interface SessionClaims {
  sub: string;
  email: string;
  name: string | null;
  /** Authentication methods for this session, e.g. ["password"], ["otp"], ["recovery"]. */
  methods: string[];
  /** Supabase auth session id (auth.sessions.id). */
  sessionId: string | null;
  /** "aal2" once a two-step code was given in this session. */
  level: string;
}

function methodsOf(amr: unknown): string[] {
  if (!Array.isArray(amr)) return [];
  return amr
    .map((entry) => (typeof entry === "string" ? entry : (entry as { method?: string })?.method))
    .filter((m): m is string => typeof m === "string");
}

/** Verified JWT claims of the current request, or null. Cached per request. */
export const getSessionClaims = cache(async (): Promise<SessionClaims | null> => {
  if (!supabaseConfigured()) return null;
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  const claims = data.claims as Record<string, unknown>;
  const meta = (claims.user_metadata ?? {}) as Record<string, unknown>;
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  if (!email) return null;
  return {
    sub: String(claims.sub),
    email,
    name: typeof meta.name === "string" && meta.name.trim() ? meta.name.trim() : null,
    methods: methodsOf(claims.amr),
    sessionId: typeof claims.session_id === "string" ? claims.session_id : null,
    level: claims.aal === "aal2" ? "aal2" : "aal1",
  };
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Access tokens are verified locally (fast), which alone would keep a token
 * usable until it expires even after sign-out elsewhere or a password reset.
 * Checking that the auth session row still exists makes revocation immediate.
 *
 * The same question answers whether a code is still owed: with two-step
 * verification switched on, a password alone opens nothing.
 */
async function sessionState(claims: SessionClaims): Promise<"live" | "code-needed" | "ended"> {
  const { sessionId, sub, level } = claims;
  if (!sessionId || !UUID.test(sessionId) || !UUID.test(sub)) return "ended";
  const rows = await prisma.$queryRaw<{ live: boolean; twoStep: boolean }[]>`
    SELECT
      EXISTS (SELECT 1 FROM auth.sessions WHERE id = ${sessionId}::uuid AND user_id = ${sub}::uuid AND (not_after IS NULL OR not_after > now())) AS live,
      EXISTS (SELECT 1 FROM auth.mfa_factors WHERE user_id = ${sub}::uuid AND status = 'verified') AS "twoStep"`;
  if (rows[0]?.live !== true) return "ended";
  return rows[0].twoStep && level !== "aal2" ? "code-needed" : "live";
}

/** The password was right, and the two-step code is still missing. */
export async function codeNeeded(): Promise<SessionClaims | null> {
  const claims = await getSessionClaims();
  return claims && (await sessionState(claims)) === "code-needed" ? claims : null;
}

/** Creates the application profile and personal workspace on first sign-in. */
async function provisionUser(claims: SessionClaims): Promise<SessionUser> {
  const fallbackName = claims.email.split("@")[0] ?? "MeetingOS user";
  const proved = await confirmationRequired();
  let user;
  try {
    user = await prisma.user.create({
      data: {
        id: claims.sub,
        email: claims.email,
        name: claims.name ?? fallbackName,
        emailVerifiedAt: proved ? new Date() : null,
        memberships: {
          create: {
            role: "owner",
            organization: { create: { name: "Personal Workspace", personal: true, createdById: claims.sub } },
          },
        },
      },
    });
    // Loaded here: the People services themselves ask who is signed in.
    const { welcome } = await import("@/lib/server/people/invitations");
    await welcome(user.id).catch((error) => console.error("[session] welcome", error instanceof Error ? error.message : error));
  } catch (error) {
    // Concurrent first requests: another request created the row first.
    user = await prisma.user.findUnique({ where: { id: claims.sub } });
    if (!user) {
      // The email belongs to a different (orphaned) profile. Never merge
      // identities automatically — that would hand one account another's data.
      throw new Error("account-conflict", { cause: error });
    }
  }
  return { id: user.id, email: user.email, name: user.name, emailVerifiedAt: user.emailVerifiedAt };
}

/** Resolves the signed-in user, or null. Safe in any server context. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const claims = await getSessionClaims();
  if (!claims) return null;

  const [state, user] = await Promise.all([
    sessionState(claims),
    prisma.user.findUnique({
      where: { id: claims.sub },
      select: { id: true, email: true, name: true, emailVerifiedAt: true },
    }),
  ]);
  if (state !== "live") return null;
  if (user) {
    // Keep the profile email in step with the auth identity (email change flow).
    if (user.email !== claims.email) {
      // Where Supabase changes an address without asking its owner, the proof was for the old one.
      const emailVerifiedAt = (await confirmationRequired()) ? user.emailVerifiedAt : null;
      await prisma.user.update({ where: { id: user.id }, data: { email: claims.email, emailVerifiedAt } }).catch(() => undefined);
      return { ...user, email: claims.email, emailVerifiedAt };
    }
    return user;
  }
  return provisionUser(claims);
});

/** Signs the current session out (revokes the refresh token) and clears cookies. */
export async function destroySession(): Promise<void> {
  if (!supabaseConfigured()) return;
  const supabase = await createServerSupabase();
  await supabase.auth.signOut({ scope: "local" });
}
