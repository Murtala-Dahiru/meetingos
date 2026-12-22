import { cookies } from "next/headers";
import { prisma } from "@/lib/server/db";
import { hashSessionToken, newSessionToken } from "@/lib/server/crypto";

/**
 * Cookie sessions. The browser holds a random opaque token in an HttpOnly
 * cookie; the database stores only its SHA-256 hash, so a database leak does
 * not leak usable sessions.
 */

export const SESSION_COOKIE = "meetingos_session";

const REMEMBER_DAYS = 30;
const SESSION_DAYS = 7;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerifiedAt: Date | null;
}

/** Creates a session row and sets the cookie. Route handlers / actions only. */
export async function createSession(userId: string, remember: boolean): Promise<void> {
  const token = newSessionToken();
  const maxAgeSeconds = (remember ? REMEMBER_DAYS : SESSION_DAYS) * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);

  await prisma.session.create({
    data: { id: hashSessionToken(token), userId, expiresAt },
  });

  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

/** Resolves the signed-in user, or null. Safe in any server context. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { id: hashSessionToken(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date()) return null;

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    emailVerifiedAt: session.user.emailVerifiedAt,
  };
}

/** Deletes the session row and clears the cookie. */
export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await prisma.session.deleteMany({ where: { id: hashSessionToken(token) } });
  }
  store.delete(SESSION_COOKIE);
}
