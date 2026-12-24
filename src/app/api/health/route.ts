import { prisma } from "@/lib/server/db";

export const dynamic = "force-dynamic";

/**
 * For uptime checks: 200 when this instance serves requests and reaches its
 * database, 503 when it doesn't. Says nothing else, because anyone may ask.
 */
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), 5000);
  });
  const ok = await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]).then(
    () => true,
    () => false,
  );
  clearTimeout(timer);
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
