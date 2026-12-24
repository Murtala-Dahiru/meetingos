import { createHash } from "node:crypto";
import { prisma } from "@/lib/server/db";

/**
 * Fixed-window limit counted in the database, so it holds when the app runs
 * on many instances. For public endpoints that write or test a secret; the
 * in-process `rateLimit` stays in front of it for cheap bursts.
 * Keys are hashed: they contain addresses of visitors.
 */
export async function sharedRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const id = createHash("sha256").update(`${process.env.APP_ENCRYPTION_KEY ?? ""}:${key}`).digest("hex");
  const now = new Date();
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt") VALUES (${id}, 1, ${new Date(now.getTime() + windowMs)})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now} THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now} THEN EXCLUDED."resetAt" ELSE "RateLimitBucket"."resetAt" END
    RETURNING "count"`;
  return Number(rows[0]?.count ?? 1) <= limit;
}

export async function clearExpiredRateLimits(): Promise<void> {
  await prisma.rateLimitBucket.deleteMany({ where: { resetAt: { lt: new Date() } } });
}
