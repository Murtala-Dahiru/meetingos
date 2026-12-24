import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed links for people without an account. A token is bound to one purpose
 * and one record, and stops working when that record is deleted.
 */
export type LinkPurpose = "rsvp" | "ics" | "booking-ics" | "booking-manage";

export function linkToken(purpose: LinkPurpose, id: string): string {
  const key = process.env.APP_ENCRYPTION_KEY;
  if (!key) throw new Error("APP_ENCRYPTION_KEY is not configured on the server");
  return createHmac("sha256", key).update(`${purpose}:${id}`).digest("hex").slice(0, 40);
}

export function verifyLinkToken(purpose: LinkPurpose, id: string, token: unknown): boolean {
  if (typeof token !== "string") return false;
  const [a, b] = [Buffer.from(linkToken(purpose, id)), Buffer.from(token)];
  return a.length === b.length && timingSafeEqual(a, b);
}
