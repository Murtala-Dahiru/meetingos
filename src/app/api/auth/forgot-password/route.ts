import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "@/lib/server/supabase";
import { writeAudit } from "@/lib/server/audit";
import { appOrigin, fail, limitedEverywhere } from "@/lib/server/auth-http";

const bodySchema = z.object({ email: z.string().trim().toLowerCase().email() });

/**
 * Sends a Supabase password-recovery email. The response never reveals whether
 * the address has an account.
 */
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid-credentials", "Enter a valid email address.", 400);
  }
  const blocked = await limitedEverywhere(request, "forgot-password", 5, { email: parsed.data.email, limit: 5 });
  if (blocked) return blocked;

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${appOrigin(request)}/auth/callback?next=/reset-password`,
  });

  if (error) {
    await writeAudit({ action: "auth.reset-requested", outcome: "error", metadata: { code: error.code ?? error.status } });
    if (error.status === 429) {
      return fail("rate-limited", "We've sent too many emails recently. Wait a few minutes and try again.", 429);
    }
    return fail("network", "We couldn't send the reset email right now. Try again in a moment.", 502);
  }

  await writeAudit({ action: "auth.reset-requested" });
  return NextResponse.json({ ok: true });
}
