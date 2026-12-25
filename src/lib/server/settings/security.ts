import { createClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { getSessionClaims, type SessionUser } from "@/lib/server/session";
import { createServerSupabase, supabasePublishableKey, supabaseUrl } from "@/lib/server/supabase";
import { deviceLabel } from "./device";
import { securityNotice } from "./notices";

/**
 * Sign-in and its protection. Supabase Auth owns passwords, sessions and
 * two-step factors; nothing of them is copied into the app's own tables.
 */

export type SecurityResult<T = object> = ({ ok: true } & T) | { ok: false; code: "invalid" | "forbidden" | "not-found" | "conflict" | "unavailable" | "rate-limited"; message: string; field?: string };
const no = (code: Exclude<SecurityResult, { ok: true }>["code"], message: string, field?: string) => ({ ok: false as const, code, message, ...(field ? { field } : {}) });

const authError = (error: { status?: number; code?: string } | null) => (error?.status === 429 ? no("rate-limited", "Too many attempts. Wait a minute and try again.") : null);

/** Whether this is the person's password. Asked in a session of its own, which ends at once. */
export async function checkPassword(email: string, password: string): Promise<SecurityResult> {
  const probe = createClient(supabaseUrl(), supabasePublishableKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (error) return authError(error) ?? (error.code === "invalid_credentials" ? no("forbidden", "That isn't your current password.", "current") : no("unavailable", "The sign-in service didn't answer. Try again in a moment."));
  await probe.auth.signOut({ scope: "local" }).catch(() => undefined);
  return { ok: true };
}

export async function changePassword(user: SessionUser, current: string, next: string): Promise<SecurityResult> {
  const known = await checkPassword(user.email, current);
  if (!known.ok) {
    if (known.code === "forbidden") await writeAudit({ userId: user.id, action: "auth.password-change", outcome: "denied", metadata: { reason: "current" } });
    return known;
  }
  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) {
    await writeAudit({ userId: user.id, action: "auth.password-change", outcome: "error", metadata: { code: error.code ?? error.status } });
    if (error.code === "same_password") return no("invalid", "Choose a password you don't use for this account already.", "next");
    if (error.code === "weak_password") return no("invalid", "Choose a stronger password. That one is too easy to guess.", "next");
    if (error.code === "reauthentication_needed") return no("forbidden", "Sign out, sign in again, and then change your password.");
    return authError(error) ?? no("unavailable", "Your password couldn't be changed. Try again in a moment.");
  }
  await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
  await writeAudit({ userId: user.id, action: "auth.password-change" });
  await securityNotice(user.id, "Your password was changed", "All other devices were signed out. If this wasn't you, reset your password now.");
  return { ok: true };
}

/** The address changes when the link sent to it is opened, or at once where Supabase asks for no confirmation. */
export async function changeEmail(user: SessionUser, password: string, email: string, origin: string): Promise<SecurityResult<{ pending: string | null }>> {
  const next = email.trim().toLowerCase();
  if (next === user.email.toLowerCase()) return no("invalid", "This is your address already.", "email");
  const known = await checkPassword(user.email, password);
  if (!known.ok) return known;
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.updateUser({ email: next }, { emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent("/settings/account?email=changed")}` });
  if (error) {
    await writeAudit({ userId: user.id, action: "auth.email-change", outcome: "error", metadata: { code: error.code ?? error.status } });
    if (error.code === "email_exists") return no("conflict", "This address can't be used. Enter another one.", "email");
    if (error.code === "email_address_invalid" || error.code === "validation_failed" || error.code === "email_address_not_authorized") return no("invalid", "No message can be sent to this address. Check it, or enter another one.", "email");
    if (error.code === "over_email_send_rate_limit") return no("rate-limited", "Too many emails were sent. Try again in an hour.");
    return authError(error) ?? no("unavailable", "The confirmation couldn't be sent. Try again in a moment.");
  }
  const changed = data.user.email?.toLowerCase() === next;
  await writeAudit({ userId: user.id, action: "auth.email-change", metadata: { stage: changed ? "changed" : "requested" } });
  if (changed) {
    // Nobody proved the new address, so it counts for nothing yet.
    await prisma.user.update({ where: { id: user.id }, data: { email: next, emailVerifiedAt: null } });
    return { ok: true, pending: null };
  }
  return { ok: true, pending: data.user.new_email ?? next };
}

/** An address waiting for its link to be opened, as the sign-in service knows it. */
export async function pendingEmail(userId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ email_change: string | null }[]>`SELECT email_change FROM auth.users WHERE id = ${userId}::uuid AND email_change_sent_at > now() - interval '24 hours'`;
  return rows[0]?.email_change || null;
}

/* ─── Sessions and history ──────────────────────────────────────────────── */

export interface SessionView {
  id: string;
  device: string;
  current: boolean;
  signedInAt: string;
  lastSeenAt: string;
  twoStep: boolean;
}

export async function listSessions(userId: string): Promise<SessionView[]> {
  const [rows, claims] = await Promise.all([
    prisma.$queryRaw<{ id: string; createdAt: Date; seenAt: Date; userAgent: string | null; aal: string | null }[]>`
      SELECT id::text AS id, created_at AS "createdAt", GREATEST(created_at, updated_at, refreshed_at AT TIME ZONE 'UTC') AS "seenAt", user_agent AS "userAgent", aal::text AS aal
      FROM auth.sessions WHERE user_id = ${userId}::uuid AND (not_after IS NULL OR not_after > now())
      ORDER BY "seenAt" DESC LIMIT 100`,
    getSessionClaims(),
  ]);
  return rows
    .map((row) => ({ id: row.id, device: deviceLabel(row.userAgent), current: row.id === claims?.sessionId, signedInAt: row.createdAt.toISOString(), lastSeenAt: row.seenAt.toISOString(), twoStep: row.aal === "aal2" }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

/** Takes effect with the next request of that device, since every request looks the session up. */
export async function endSession(user: SessionUser, sessionId: string): Promise<SecurityResult> {
  const count = await prisma.$executeRaw`DELETE FROM auth.sessions WHERE id = ${sessionId}::uuid AND user_id = ${user.id}::uuid`;
  if (count === 0) return no("not-found", "This device is signed out already.");
  await writeAudit({ userId: user.id, action: "auth.session-end", targetType: "session", targetId: sessionId });
  return { ok: true };
}

export async function endOtherSessions(user: SessionUser): Promise<SecurityResult<{ ended: number }>> {
  const claims = await getSessionClaims();
  if (!claims?.sessionId) return no("forbidden", "Sign in again first.");
  const ended = await prisma.$executeRaw`DELETE FROM auth.sessions WHERE user_id = ${user.id}::uuid AND id <> ${claims.sessionId}::uuid`;
  await writeAudit({ userId: user.id, action: "auth.session-end-others", metadata: { ended } });
  return { ok: true, ended };
}

const HISTORY: Record<string, string> = {
  "auth.sign-in": "Signed in",
  "auth.sign-out": "Signed out",
  "auth.password-reset": "Password reset by email",
  "auth.password-change": "Password changed",
  "auth.email-change": "New email address requested",
  "auth.session-end": "A device was signed out",
  "auth.session-end-others": "All other devices were signed out",
  "auth.two-step-on": "Two-step verification switched on",
  "auth.two-step-off": "Two-step verification switched off",
  "account.export": "A copy of your data was downloaded",
};
export interface HistoryEntry {
  id: string;
  what: string;
  device: string | null;
  failed: boolean;
  at: string;
}
export async function securityHistory(userId: string): Promise<HistoryEntry[]> {
  const rows = await prisma.auditEvent.findMany({ where: { userId, action: { in: Object.keys(HISTORY) } }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, action: true, outcome: true, metadata: true, createdAt: true } });
  return rows.map((row) => {
    let device: unknown = null;
    try {
      device = (JSON.parse(row.metadata) as { device?: unknown }).device;
    } catch {
      // Cut off or old: then without it.
    }
    return { id: row.id, what: HISTORY[row.action]!, device: typeof device === "string" ? device : null, failed: row.outcome !== "success", at: row.createdAt.toISOString() };
  });
}

/** Written down after signing in succeeded. The first time on a kind of device, the person is told. */
export async function recordSignIn(userId: string): Promise<void> {
  const device = deviceLabel((await headers()).get("user-agent"));
  const before = await prisma.auditEvent.findMany({ where: { userId, action: "auth.sign-in", outcome: "success" }, orderBy: { createdAt: "desc" }, take: 200, select: { metadata: true } }).catch(() => []);
  await writeAudit({ userId, action: "auth.sign-in", metadata: { device } });
  // Older entries don't name a device, so they can't tell a new one.
  const known = before.flatMap((row) => /"device":"([^"]+)"/.exec(row.metadata)?.[1] ?? []);
  if (known.length > 0 && !known.includes(device)) await securityNotice(userId, `New sign-in: ${device}`, "If this wasn't you, change your password and sign out the other devices.");
}

/* ─── Two-step verification ─────────────────────────────────────────────── */

export async function twoStepOn(userId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ on: boolean }[]>`SELECT EXISTS (SELECT 1 FROM auth.mfa_factors WHERE user_id = ${userId}::uuid AND status = 'verified') AS "on"`;
  return rows[0]?.on === true;
}

/** A new key for an authenticator app. It counts for nothing until a code from it was given. */
export async function startTwoStep(user: SessionUser, password: string): Promise<SecurityResult<{ factorId: string; qr: string; secret: string }>> {
  if (await twoStepOn(user.id)) return no("conflict", "Two-step verification is on already.");
  const known = await checkPassword(user.email, password);
  if (!known.ok) return known;
  const supabase = await createServerSupabase();
  // Left over from a start that wasn't finished.
  const { data: before } = await supabase.auth.mfa.listFactors();
  for (const factor of before?.all ?? []) if (factor.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: factor.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: "MeetingOS", friendlyName: "Authenticator app" });
  if (error || !data) {
    console.error("[security] two-step", error?.code ?? "failed");
    return authError(error) ?? no("unavailable", "Two-step verification can't be switched on right now.");
  }
  return { ok: true, factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

export async function finishTwoStep(user: SessionUser, factorId: string, code: string): Promise<SecurityResult> {
  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return authError(error) ?? no("invalid", "This code isn't right. Enter the newest one from the app.", "code");
  await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
  await writeAudit({ userId: user.id, action: "auth.two-step-on" });
  await securityNotice(user.id, "Two-step verification is on", "From now on, signing in needs a code from your authenticator app.");
  return { ok: true };
}

export async function stopTwoStep(user: SessionUser, password: string): Promise<SecurityResult> {
  const known = await checkPassword(user.email, password);
  if (!known.ok) return known;
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return no("unavailable", "The sign-in service didn't answer. Try again in a moment.");
  for (const factor of data.all) {
    const { error: failed } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
    if (failed) return authError(failed) ?? no("unavailable", "Two-step verification couldn't be switched off. Try again in a moment.");
  }
  await writeAudit({ userId: user.id, action: "auth.two-step-off" });
  await securityNotice(user.id, "Two-step verification is off", "Your password alone is enough to sign in now. If this wasn't you, change it.");
  return { ok: true };
}

/** The second half of signing in. */
export async function answerCode(code: string): Promise<SecurityResult> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return no("forbidden", "Sign in with your password first.");
  let failed: { status?: number; code?: string } | null = null;
  for (const factor of data.totp) {
    const answer = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (!answer.error) return { ok: true };
    failed = answer.error;
  }
  return authError(failed) ?? no("invalid", "This code isn't right. Enter the newest one from your app.", "code");
}
