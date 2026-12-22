/**
 * Test setup: a throwaway SQLite database per test process, with the real
 * migrations applied. Pure-logic tests never touch it; pipeline tests get a
 * clean, isolated database (never the development database).
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";

const globalState = globalThis as unknown as { __meetingosTestDb?: string };

if (!globalState.__meetingosTestDb) {
  const dbPath = path.join(process.cwd(), ".data", `test-${randomUUID()}.db`);
  process.env.DATABASE_URL = `file:${dbPath}`;
  globalState.__meetingosTestDb = dbPath;

  // Deterministic test key for the token vault (never a production secret).
  process.env.APP_ENCRYPTION_KEY ??= "dGVzdC1vbmx5LWVuY3J5cHRpb24ta2V5LTMyLWJ5dGVzLWR1bW15IQ==";

  execSync("npx prisma migrate deploy", {
    stdio: "pipe",
    env: { ...process.env },
  });
}
