import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * Setting a new password requires a valid reset token, and tokens are only
 * delivered by email (not configured in this environment — see
 * forgot-password/route.ts). Until the provider exists, every call fails
 * honestly with `email-delivery-unavailable`.
 */

const bodySchema = z.object({
  token: z.string().min(10).max(200),
  password: z.string().min(8).max(200),
});

export async function POST(request: Request) {
  const limit = rateLimit(`reset-password:${clientIp(request)}`, 5, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "rate-limited", message: "Too many attempts. Wait a minute and try again." },
      { status: 429 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "invalid-credentials", message: "Enter a valid password (8+ characters)." },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: false,
    code: "email-delivery-unavailable",
    message:
      "Reset links can't be delivered in this environment yet, so this link can't be verified. The flow goes live with the email provider.",
  });
}
