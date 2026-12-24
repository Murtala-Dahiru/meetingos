import { storage } from "@/lib/server/communicate/storage";
import { prisma } from "@/lib/server/db";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/** The host's profile picture, only while they chose to show it on their booking page. */
export async function GET(request: Request, context: { params: Promise<{ slug: string }> }) {
  const none = new Response(null, { status: 404 });
  if (!rateLimit(`book-photo:${clientIp(request)}`, 120, 60_000).allowed) return new Response(null, { status: 429 });
  const { slug } = await context.params;
  const host = await prisma.schedulingPreference.findFirst({ where: { bookingSlug: slug, bookingUsePhoto: true }, select: { user: { select: { photo: true } } } });
  const photo = host?.user.photo;
  if (!photo) return none;
  try {
    const stored = await fetch(await storage().link(photo.storageKey, 60), { signal: AbortSignal.timeout(15_000) });
    if (!stored.ok) return none;
    return new Response(stored.body, {
      headers: { "Content-Type": photo.mimeType, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" },
    });
  } catch {
    return none;
  }
}
