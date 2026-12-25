import { prisma } from "@/lib/server/db";

/**
 * The newest migration this build was made with (next.config.ts). Code that
 * runs before its migrations fails on some screens and not on others, which
 * looks like anything but a database that is behind. So it is said out loud:
 * in the log at the start, and by /api/health.
 */
export async function databaseBehind(needed = process.env.LATEST_MIGRATION): Promise<string | null> {
  if (!needed) return null;
  const [table] = await prisma.$queryRaw<{ found: boolean }[]>`SELECT to_regclass('_prisma_migrations') IS NOT NULL AS found`;
  // Previews and tests get their tables without migrations.
  if (!table?.found) return null;
  const done = await prisma.$queryRaw<unknown[]>`SELECT 1 FROM "_prisma_migrations" WHERE migration_name = ${needed} AND finished_at IS NOT NULL AND rolled_back_at IS NULL`;
  return done.length > 0 ? null : needed;
}
