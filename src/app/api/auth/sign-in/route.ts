import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "@/lib/server/supabase";
import { getSessionUser } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { fail, limited } from "@/lib/server/auth-http";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
  remember: z.boolean().default(true),
});

export async function POST(request: Request) {
  const blocked = limited(request, "sign-in", 10);
  if (blocked) return blocked;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid-credentials", "Enter a valid email and password.", 400);
  }

  const { email, password } = parsed.data;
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
  await writeAudit({ userId: user?.id ?? data.user.id, action: "auth.sign-in" });
  return NextResponse.json({ ok: true });
}
