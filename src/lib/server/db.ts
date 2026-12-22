import { PrismaClient } from "@prisma/client";

/**
 * Server-side Prisma singleton. Import only from server code (route handlers,
 * server components, server actions) — never from client components.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
