import { PrismaClient } from "@prisma/client";

/**
 * Server-side Prisma singleton. Import only from server code (route handlers,
 * server components, server actions) — never from client components.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * The database is a network round trip away and a transaction here often
 * waits for a lock first, which Prisma's 5 second default doesn't allow for.
 */
const createClient = () => new PrismaClient({ transactionOptions: { timeout: 30_000, maxWait: 15_000 } });

// Shared through globalThis in production too: pages and API routes are built
// into separate bundles, and each would otherwise open a pool of its own.
export const prisma = (globalForPrisma.prisma ??= createClient());
