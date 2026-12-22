import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { hashPassword } from "@/lib/server/crypto";
import { createSession } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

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
});

export async function POST(request: Request) {
  const limit = rateLimit(`sign-up:${clientIp(request)}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "rate-limited", message: "Too many attempts. Wait a minute and try again." },
      { status: 429 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "invalid-credentials", message: parsed.error.issues[0]?.message ?? "Check the form and try again." },
      { status: 400 },
    );
  }

  const { name, email, password } = parsed.data;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json(
      {
        ok: false,
        code: "email-exists",
        message: "An account with this email already exists. Try signing in instead.",
      },
      { status: 409 },
    );
  }

  // Every account owns a personal organization from day one. Organization
  // membership never grants mailbox access — connected mailboxes are owned by
  // the user who connected them (enforced in every inbox query).
  const user = await prisma.user.create({
    data: {
      email,
      name,
      passwordHash: hashPassword(password),
      memberships: {
        create: {
          role: "owner",
          organization: { create: { name: "Personal Workspace" } },
        },
      },
    },
  });

  // Email verification requires a delivery provider that isn't configured in
  // this environment; the account is usable immediately and the verify-email
  // screen explains the limitation honestly.
  await createSession(user.id, true);
  await writeAudit({ userId: user.id, action: "auth.sign-up" });
  return NextResponse.json({ ok: true });
}
