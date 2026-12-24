import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { forgetZoomAccount } from "@/lib/server/conferencing/connections";
import { conferenceDeletedAtProvider } from "@/lib/server/conferencing/service";
import { prisma } from "@/lib/server/db";
import { recordEvent } from "@/lib/server/inbox/providers/watch";

const MAX_AGE_MS = 5 * 60_000;
const MAX_BYTES = 100_000;

const schema = z.object({
  event: z.string().max(100),
  payload: z.looseObject({
    // Zoom asks for a signature of this value. A narrow format keeps the
    // endpoint from signing anything that could pass for a real message.
    plainToken: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
    user_id: z.string().max(200).optional(),
    object: z.looseObject({ id: z.union([z.string(), z.number()]).optional() }).optional(),
  }),
});

/** Zoom events: meetings deleted there, and people who removed the app. */
export async function POST(request: Request) {
  const secret = process.env.ZOOM_WEBHOOK_SECRET;
  if (!secret) return new NextResponse(null, { status: 404 });
  const refused = new NextResponse(null, { status: 401 });
  const timestamp = request.headers.get("x-zm-request-timestamp") ?? "";
  const signature = request.headers.get("x-zm-signature") ?? "";
  if (!/^\d{9,14}$/.test(timestamp)) return refused;
  const sentAt = Number(timestamp) * (timestamp.length > 11 ? 1 : 1000);
  if (Math.abs(Date.now() - sentAt) > MAX_AGE_MS) return refused;
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return new NextResponse(null, { status: 413 });
  const hmac = (value: string) => createHmac("sha256", secret).update(value).digest("hex");
  const expected = Buffer.from(`v0=${hmac(`v0:${timestamp}:${raw}`)}`);
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return refused;

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return new NextResponse(null, { status: 400 });
  const { event, payload } = parsed.data;

  if (event === "endpoint.url_validation") {
    if (!payload.plainToken) return new NextResponse(null, { status: 400 });
    return NextResponse.json({ plainToken: payload.plainToken, encryptedToken: hmac(payload.plainToken) });
  }
  const dedupeKey = createHash("sha256").update(raw).digest("hex");
  if (!(await recordEvent("zoom", dedupeKey, null))) return new NextResponse(null, { status: 204 });
  try {
    if (event === "app_deauthorized" && payload.user_id) await forgetZoomAccount(payload.user_id);
    if (event === "meeting.deleted" && payload.object?.id) await conferenceDeletedAtProvider(String(payload.object.id));
  } catch (error) {
    // Zoom sends it again, and then it must not count as already seen.
    await prisma.providerEvent.deleteMany({ where: { provider: "zoom", dedupeKey } });
    console.error("[zoom-webhook] failed", event, error instanceof Error ? error.name : "unknown");
    return new NextResponse(null, { status: 500 });
  }
  return new NextResponse(null, { status: 204 });
}
