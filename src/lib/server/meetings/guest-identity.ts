import { createHmac, timingSafeEqual } from "node:crypto";
import { randomKey } from "@/lib/server/crypto";

/**
 * The guest identity cookie: `<guestKey>.<name>.<signature>`.
 *
 * The key is what admission, removal and note ownership are tied to, so the
 * cookie is signed: a value the server did not issue is treated as no
 * identity at all. It never leaves the server in any response.
 */

export const GUEST_COOKIE = "meetingos_guest";

export interface GuestIdentity {
  guestKey: string;
  name: string;
}

const MAX_NAME = 80;

function sign(payload: string): string {
  const secret = process.env.APP_ENCRYPTION_KEY;
  if (!secret) throw new Error("APP_ENCRYPTION_KEY is not configured on the server");
  return createHmac("sha256", `guest-identity:${secret}`).update(payload).digest("base64url");
}

export function newGuest(name?: string): GuestIdentity {
  return { guestKey: `g_${randomKey(12)}`, name: cleanGuestName(name) };
}

/** Removes control and direction characters, so a name can't disguise another. */
export function cleanGuestName(name?: string): string {
  const clean = (name ?? "")
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME);
  return clean || "Guest";
}

export function encodeGuestCookie(guest: GuestIdentity): string {
  const payload = `${guest.guestKey}.${Buffer.from(guest.name, "utf8").toString("base64url")}`;
  return `${payload}.${sign(payload)}`;
}

export function decodeGuestCookie(raw: string | undefined): GuestIdentity | null {
  const parts = raw?.split(".") ?? [];
  if (parts.length !== 3) return null;
  const [guestKey, name, signature] = parts as [string, string, string];
  const expected = Buffer.from(sign(`${guestKey}.${name}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { guestKey, name: cleanGuestName(Buffer.from(name, "base64url").toString("utf8")) };
}
