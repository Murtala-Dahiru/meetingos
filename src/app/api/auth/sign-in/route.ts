import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { verifyPassword } from "@/lib/server/crypto";
import { createSession } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
  remember: z.boolean().default(true),
});

export async function POST(request: Request) {
  const limit = rateLimit(`sign-in:${clientIp(request)}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        ok: false,
        code: "rate-limited",
        message: "Too many attempts. Wait a minute and try again.",
      },
      { status: 429, headers: { "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)) } },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "invalid-credentials", message: "Enter a valid email and password." },
      { status: 400 },
    );
  }

  const { email, password, remember } = parsed.data;
  const user = await prisma.user.findUnique({ where: { email } });

  if (!user || !verifyPassword(password, user.passwordHash)) {
    await writeAudit({
      action: "auth.sign-in",
      outcome: "denied",
      metadata: { reason: "invalid-credentials" },
    });
    return NextResponse.json(
      {
        ok: false,
        code: "invalid-credentials",
        message: "That email and password combination doesn't match our records.",
      },
      { status: 401 },
    );
  }

  await createSession(user.id, remember);
  await writeAudit({ userId: user.id, action: "auth.sign-in" });
  return NextResponse.json({ ok: true });
}
