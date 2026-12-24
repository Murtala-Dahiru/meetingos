import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "@/lib/server/supabase";
import { getSessionClaims } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { fail, limitedEverywhere } from "@/lib/server/auth-http";

const bodySchema = z.object({
  password: z
    .string()
    .min(8)
    .max(200)
    .refine((value) => /[a-zA-Z]/.test(value) && /[0-9]/.test(value)),
});

/**
 * Sets a new password. Only allowed for a session that was established by the
 * recovery link (/auth/callback exchanges it and Supabase marks the session's
 * `amr` as recovery/otp). An ordinary signed-in session cannot change the
 * password here without proving control of the mailbox.
 */
export async function POST(request: Request) {
  const blocked = await limitedEverywhere(request, "reset-password", 5);
  if (blocked) return blocked;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid-credentials", "Use at least 8 characters with a letter and a number.", 400);
  }

  const claims = await getSessionClaims();
  if (!claims || !claims.methods.some((m) => m === "recovery" || m === "otp")) {
    return fail("invalid-link", "This reset link has expired or was already used. Request a new one.", 401);
  }

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    await writeAudit({ userId: claims.sub, action: "auth.password-reset", outcome: "error", metadata: { code: error.code ?? error.status } });
    if (error.code === "same_password") {
      return fail("invalid-credentials", "Choose a password you haven't used for this account.", 400);
    }
    if (error.code === "weak_password") {
      return fail("invalid-credentials", "Choose a stronger password — that one is too easy to guess.", 400);
    }
    if (error.code === "insufficient_aal") {
      return fail("mfa-required", "This account uses two-step verification. Enter the code from your authenticator app first.", 403);
    }
    return fail("network", "We couldn't update your password. Request a new link and try again.", 502);
  }

  // Revoke every other session for this account after a reset.
  await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
  await writeAudit({ userId: claims.sub, action: "auth.password-reset" });
  return NextResponse.json({ ok: true });
}
