import { NextResponse } from "next/server";
import { z } from "zod";
import { calendarOAuthId } from "@/lib/server/calendar/providers/registry";
import { prisma } from "@/lib/server/db";
import { OAUTH, oauthConfigured, startAuthorization } from "@/lib/server/inbox/providers/oauth";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

const bodySchema = z.object({ accountId: z.string().min(1).optional() });

/** Starts connecting (or reconnecting) a calendar. Returns the consent page address. */
export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  const { provider } = await context.params;
  const oauthId = calendarOAuthId(provider);
  if (!oauthId) return NextResponse.json({ ok: false, message: "Unknown provider." }, { status: 404 });
  if (!oauthConfigured(oauthId)) {
    return NextResponse.json(
      { ok: false, message: `${OAUTH[oauthId].label} isn't set up for this workspace yet.` },
      { status: 503 },
    );
  }
  if (!rateLimit(`calendar-oauth:${user.id}`, 10, 10 * 60_000).allowed) {
    return NextResponse.json({ ok: false, message: "Too many attempts. Try again in a few minutes." }, { status: 429 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });

  let reconnect = null;
  if (parsed.data.accountId) {
    const account = await prisma.calendarAccount.findFirst({
      where: { id: parsed.data.accountId, userId: user.id, provider },
      select: { id: true, emailAddress: true },
    });
    if (!account) return NextResponse.json({ ok: false, message: "Account not found." }, { status: 404 });
    reconnect = { accountId: account.id, emailAddress: account.emailAddress };
  }
  return NextResponse.json({ ok: true, url: await startAuthorization(user.id, oauthId, reconnect) });
}
