import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "@/lib/server/supabase";
import { getSessionUser } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { confirmationUrl, fail, limitedEverywhere } from "@/lib/server/auth-http";

const bodySchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z
    .string()
    .min(8, "Use at least 8 characters.")
    .max(200)
    .refine((value) => /[a-zA-Z]/.test(value) && /[0-9]/.test(value), {
      message: "Include at least one letter and one number.",
    }),
  /** Where the person was going, such as an invitation. */
  next: z.string().max(2000).optional(),
});

/**
 * Registration through Supabase Auth, which decides whether an address has to
 * be confirmed first (Authentication → Sign In / Providers → Email):
 *
 * - On: no session until the link in the email is opened (/auth/callback). The
 *   response is the same for an address that is registered already.
 * - Off: the session starts here and the setup follows at once. The address
 *   counts as unproved (lib/server/address-proof.ts), and an address that is
 *   taken has to be refused, which tells the caller that it is.
 */
export async function POST(request: Request) {
  const blocked = await limitedEverywhere(request, "sign-up", 10);
  if (blocked) return blocked;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid-credentials", parsed.error.issues[0]?.message ?? "Check the form and try again.", 400);
  }

  const { name, email, password } = parsed.data;
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { name, onboarding: { status: "pending", step: "profile" } },
      emailRedirectTo: confirmationUrl(request, parsed.data.next),
    },
  });

  if (error) {
    await writeAudit({ action: "auth.sign-up", outcome: "error", metadata: { code: error.code ?? error.status } });
    if (error.code === "over_email_send_rate_limit" || error.status === 429) {
      return fail("rate-limited", "We've sent too many emails recently. Wait a few minutes and try again.", 429);
    }
    if (error.code === "weak_password") {
      return fail("invalid-credentials", "Choose a stronger password — that one is too easy to guess.", 400);
    }
    if (error.code === "user_already_exists" || error.code === "email_exists") {
      return fail("email-exists", "An account with this email already exists. Try signing in instead.", 409);
    }
    return fail("network", "We couldn't create your account right now. Try again in a moment.", 502);
  }

  const confirmed = Boolean(data.session);
  // Profile and personal workspace before the first page asks for them. The page makes them if this fails.
  if (confirmed) await getSessionUser().catch((error) => console.error("[auth] profile not made at sign-up", error instanceof Error ? error.message : "unknown"));
  await writeAudit({ userId: confirmed ? data.user?.id : null, action: "auth.sign-up", metadata: { confirmationRequired: !confirmed } });
  return NextResponse.json({ ok: true, data: { confirmationRequired: !confirmed } });
}
