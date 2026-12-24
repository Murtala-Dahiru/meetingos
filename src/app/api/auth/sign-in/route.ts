import { NextResponse } from "next/server";
import { z } from "zod";
import { cookies } from "next/headers";
import { SESSION_ONLY_COOKIE } from "@/lib/auth-cookies";
import { readOnboarding } from "@/lib/onboarding";
import { AUTH_COOKIE_OPTIONS, createServerSupabase } from "@/lib/server/supabase";
import { codeNeeded, getSessionUser } from "@/lib/server/session";
import { signedInAnswer } from "@/lib/server/settings/sign-in-state";
import { writeAudit } from "@/lib/server/audit";
import { fail, limitedEverywhere } from "@/lib/server/auth-http";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
  remember: z.boolean().default(true),
});

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid-credentials", "Enter a valid email and password.", 400);
  }
  const blocked = await limitedEverywhere(request, "sign-in", 10, { email: parsed.data.email, limit: 30 });
  if (blocked) return blocked;

  const { email, password, remember } = parsed.data;
  // Set first: the session cookies written below depend on it.
  const store = await cookies();
  if (remember) store.delete(SESSION_ONLY_COOKIE);
  else store.set(SESSION_ONLY_COOKIE, "1", AUTH_COOKIE_OPTIONS);
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    const reason = error?.code ?? "unknown";
    await writeAudit({ action: "auth.sign-in", outcome: "denied", metadata: { reason } });
    if (reason === "email_not_confirmed") {
      return fail(
        "email-not-confirmed",
        "Confirm your email address first — open the link we sent you, or request a new one.",
        403,
      );
    }
    if (error?.status === 429) {
      return fail("rate-limited", "Too many attempts. Wait a minute and try again.", 429);
    }
    return fail("invalid-credentials", "That email and password combination doesn't match our records.", 401);
  }

  // Provision the application profile now rather than on the first page load.
  // (getSessionUser reads the cookies just written by signInWithPassword.)
  const user = await getSessionUser().catch(() => null);
  if (!user && (await codeNeeded().catch(() => null))) return fail("mfa-required", "Enter the code from your authenticator app.", 403);
  return NextResponse.json({ ok: true, data: { setup: readOnboarding(data.user.user_metadata?.onboarding).status === "pending", ...(await signedInAnswer(user?.id ?? data.user.id)) } });
}
