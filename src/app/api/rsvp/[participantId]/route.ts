import { NextResponse } from "next/server";
import { z } from "zod";
import { recordRsvp } from "@/lib/server/calendar/operations";
import { verifyLinkToken } from "@/lib/server/calendar/tokens";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

const schema = z.object({
  response: z.enum(["accepted", "declined", "tentative"]),
  token: z.string().min(20).max(80),
});

/** Guest reply through the signed link in their own invitation. */
export async function POST(request: Request, context: { params: Promise<{ participantId: string }> }) {
  const { participantId } = await context.params;
  if (!rateLimit(`rsvp:${clientIp(request)}`, 20, 10 * 60_000).allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests. Try again in a few minutes." }, { status: 429 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Invalid response." }, { status: 400 });
  if (!verifyLinkToken("rsvp", participantId, parsed.data.token)) {
    return NextResponse.json({ ok: false, message: "This link is invalid." }, { status: 403 });
  }
  const result = await recordRsvp(participantId, parsed.data.response);
  return result.ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ ok: false, message: result.message }, { status: result.code === "not-found" ? 404 : 409 });
}
