import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { hashPassword } from "@/lib/server/crypto";
import { createSession } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * Demo Mode sign-in — a separate authentication path from production.
 *
 * - Disabled unless DEMO_MODE_ENABLED=true (set it to "false" or remove the
 *   key before launch and this route refuses every request).
 * - Provisions a dedicated demo@meetingos.dev workspace with isolated sample
 *   data only: the development mailbox (labeled sample conversations) and
 *   the development calendar (labeled sample events). It cannot touch real
 *   user accounts — it only ever signs in the single demo identity.
 * - No Supabase, OAuth, or email verification involved.
 * - Audited distinctly (action "auth.demo-sign-in") so demo usage is
 *   traceable and separable from production authentication.
 */

const DEMO_EMAIL = "demo@meetingos.dev";
const DEMO_PASSWORD = "preview2026";

export async function POST(request: Request) {
  const limit = rateLimit(`demo-sign-in:${clientIp(request)}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "rate-limited", message: "Too many attempts. Wait a minute and try again." },
      { status: 429 },
    );
  }

  if (process.env.DEMO_MODE_ENABLED !== "true") {
    return NextResponse.json(
      {
        ok: false,
        code: "demo-disabled",
        message: "Demo Mode is currently disabled on this deployment.",
      },
      { status: 403 },
    );
  }

  try {
    // Provision-or-reuse the single demo workspace (isolated sample data only).
    let user = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          email: DEMO_EMAIL,
          name: "Demo User",
          passwordHash: hashPassword(DEMO_PASSWORD),
          emailVerifiedAt: new Date(), // demo identity: no email verification flow
          memberships: {
            create: { role: "owner", organization: { create: { name: "Personal Workspace" } } },
          },
        },
      });
    }

    await createSession(user.id, true);

    // Sample data for the demo session (both clearly labeled as sample data).
    const { connectDevAccount } = await import("@/lib/server/inbox/accounts");
    await connectDevAccount(user.id).catch(() => undefined);
    const { connectDevCalendarAccount } = await import("@/lib/server/calendar/sync");
    await connectDevCalendarAccount(user.id).catch(() => undefined);

    await writeAudit({
      userId: user.id,
      action: "auth.demo-sign-in",
      metadata: { mode: "demo" },
    });

    return NextResponse.json({ ok: true, demo: true });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        code: "demo-error",
        message: "Demo Mode could not start. Try again in a moment.",
        detail: error instanceof Error ? error.message.slice(0, 200) : undefined,
      },
      { status: 500 },
    );
  }
}
