import { prisma } from "@/lib/server/db";

/**
 * Who has proved that an email address is theirs: `User.emailVerifiedAt`.
 *
 * With "Confirm email" on in Supabase, nobody gets a session before opening
 * the link, so a session is proof. With it off, Supabase marks every new or
 * changed address as confirmed without asking anybody. Then only opening a
 * link we mailed counts (/auth/callback), and until that happens the address
 * opens nothing: no invitation, no shared event, no meeting.
 */

const KEEP_MS = 5 * 60_000;
let known: { required: boolean; until: number } | null = null;

/** The setting as Supabase has it now. Not knowing means not vouching for anybody. */
export async function confirmationRequired(): Promise<boolean> {
  if (known && known.until > Date.now()) return known.required;
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return false;
  try {
    const response = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key }, cache: "no-store", signal: AbortSignal.timeout(5_000) });
    const settings = (await response.json()) as { mailer_autoconfirm?: unknown };
    if (!response.ok || typeof settings.mailer_autoconfirm !== "boolean") throw new Error(`Supabase Auth answered ${response.status}`);
    known = { required: !settings.mailer_autoconfirm, until: Date.now() + KEEP_MS };
    return known.required;
  } catch (error) {
    console.error("[auth] settings unavailable", error instanceof Error ? error.message : "unknown");
    return false;
  }
}

/** Test helper. */
export function forgetConfirmationSetting(): void {
  known = null;
}

/** Somebody opened a link that was mailed to this address. */
export async function addressProved(userId: string, email: string): Promise<void> {
  await prisma.user.updateMany({ where: { id: userId, email: email.toLowerCase(), emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
}

/** The address in lower case if the account that has it proved it, else null. */
export async function provenAddress(email: string | null | undefined): Promise<string | null> {
  if (!email) return null;
  const match = email.toLowerCase();
  const account = await prisma.user.findUnique({ where: { email: match }, select: { emailVerifiedAt: true } });
  return account?.emailVerifiedAt ? match : null;
}
