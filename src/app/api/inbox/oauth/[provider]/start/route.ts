import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { isOAuthProvider, OAUTH, oauthConfigured, startAuthorization } from "@/lib/server/inbox/providers/oauth";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

const bodySchema = z.object({ accountId: z.string().min(1).optional() });

/** Starts connecting (or reconnecting) a mailbox. Returns the consent page address. */
export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  const { provider } = await context.params;
  if (!isOAuthProvider(provider)) {
    return NextResponse.json({ ok: false, message: "Unknown provider." }, { status: 404 });
  }
  if (!oauthConfigured(provider)) {
    return NextResponse.json(
      { ok: false, message: `${OAUTH[provider].label} isn't set up for this workspace yet.` },
      { status: 503 },
    );
  }
  if (!rateLimit(`inbox-oauth:${user.id}`, 10, 10 * 60_000).allowed) {
    return NextResponse.json({ ok: false, message: "Too many attempts. Try again in a few minutes." }, { status: 429 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });

  let reconnect = null;
  if (parsed.data.accountId) {
    const account = await prisma.connectedAccount.findFirst({
      where: { id: parsed.data.accountId, userId: user.id, provider },
      select: { id: true, emailAddress: true },
    });
    if (!account) return NextResponse.json({ ok: false, message: "Account not found." }, { status: 404 });
    reconnect = { accountId: account.id, emailAddress: account.emailAddress };
  }
  return NextResponse.json({ ok: true, url: await startAuthorization(user.id, provider, reconnect) });
}
