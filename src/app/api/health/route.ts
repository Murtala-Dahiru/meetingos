import { prisma } from "@/lib/server/db";
import { databaseBehind } from "@/lib/server/schema-check";

export const dynamic = "force-dynamic";

/**
 * For uptime checks: 200 when this instance serves requests and its database
 * answers and has the tables this version needs, else 503. `reason` is one of
 * two words and nothing else, because anyone may ask.
 */
export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), 5000);
  });
  const check = prisma.$queryRaw`SELECT 1`.then(() => databaseBehind()).then((behind) => (behind ? "database-behind" : null));
  const reason = await Promise.race([check, timeout]).catch(() => "database-unreachable");
  clearTimeout(timer);
  return Response.json(reason ? { ok: false, reason } : { ok: true }, { status: reason ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
