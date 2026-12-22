import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "@/lib/server/supabase";
import { appOrigin, fail, limited } from "@/lib/server/auth-http";

const bodySchema = z.object({ email: z.string().trim().toLowerCase().email() });

/** Re-sends the sign-up confirmation email (no account enumeration). */
export async function POST(request: Request) {
  const blocked = limited(request, "resend-verification", 3);
  if (blocked) return blocked;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid-credentials", "Enter a valid email address.", 400);
  }

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: parsed.data.email,
    options: { emailRedirectTo: `${appOrigin(request)}/auth/callback?next=/onboarding` },
  });
  if (error) {
    if (error.status === 429) {
      return fail("rate-limited", "We've sent too many emails recently. Wait a few minutes and try again.", 429);
    }
    return fail("network", "We couldn't resend the email right now. Try again in a moment.", 502);
  }
  return NextResponse.json({ ok: true });
}
