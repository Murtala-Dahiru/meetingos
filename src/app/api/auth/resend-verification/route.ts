import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * Verification emails require an email delivery provider, which isn't
 * configured in this environment. Accounts are active immediately after
 * sign-up; the verify-email screen explains the limitation honestly.
 */

const bodySchema = z.object({ email: z.string().trim().toLowerCase().email() });

export async function POST(request: Request) {
  const limit = rateLimit(`resend-verification:${clientIp(request)}`, 5, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "rate-limited", message: "Too many attempts. Wait a minute and try again." },
      { status: 429 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "invalid-credentials", message: "Enter a valid email address." },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: false,
    code: "email-delivery-unavailable",
    message:
      "Verification emails need an email provider, which isn't configured in this environment yet. Your account already works — verification arrives with the email provider.",
  });
}
