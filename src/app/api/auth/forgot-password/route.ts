import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { writeAudit } from "@/lib/server/audit";
import { getSessionUser } from "@/lib/server/session";

/**
 * Password reset requires sending an email — and email delivery (SMTP or a
 * transactional provider) is not configured in this environment. The endpoint
 * validates the request, records it, and returns an honest
 * `email-delivery-unavailable` result. Never a fake "check your inbox".
 */

const bodySchema = z.object({ email: z.string().trim().toLowerCase().email() });

const DELIVERY_UNAVAILABLE =
  "Password reset links are sent by email, and email delivery isn't configured in this environment yet. This flow goes live with the email provider — nothing was sent.";

export async function POST(request: Request) {
  const limit = rateLimit(`forgot-password:${clientIp(request)}`, 5, 60_000);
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

  const user = await getSessionUser();
  await writeAudit({
    userId: user?.id ?? null,
    action: "auth.reset-requested",
    outcome: "error",
    metadata: { reason: "email-delivery-unavailable" },
  });

  return NextResponse.json({
    ok: false,
    code: "email-delivery-unavailable",
    message: DELIVERY_UNAVAILABLE,
  });
}
