/**
 * Test database: a throwaway Postgres schema on the configured Supabase
 * database (`test_<random>`), created from prisma/schema.prisma before the run
 * and dropped afterwards. Tests never read or write the `public` schema that
 * holds application data.
 *
 * Requires DIRECT_URL (session pooler or direct connection) in .env.
 */
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

function loadEnv(): Record<string, string> {
  try {
    const text = readFileSync(path.join(process.cwd(), ".env"), "utf8");
    return Object.fromEntries(
      text
        .split(/\r?\n/)
        .filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
        .map((l) => {
          const i = l.indexOf("=");
          return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")];
        }),
    );
  } catch {
    return {};
  }
}

function withSchema(url: string, schema: string): string {
  const u = new URL(url);
  u.searchParams.delete("pgbouncer");
  u.searchParams.set("schema", schema);
  // Session pooler client slots are limited; keep each worker's pool small.
  u.searchParams.set("connection_limit", "3");
  return u.toString();
}

export default function setup() {
  const base = process.env.TEST_DATABASE_URL ?? process.env.DIRECT_URL ?? loadEnv().DIRECT_URL;
  if (!base) throw new Error("Set DIRECT_URL (or TEST_DATABASE_URL) to run database tests.");

  const schema = `test_${randomBytes(6).toString("hex")}`;
  const url = withSchema(base, schema);
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
  process.env.APP_ENCRYPTION_KEY ??= "dGVzdC1vbmx5LWVuY3J5cHRpb24ta2V5LTMyLWJ5dGVzLWR1bW15IQ==";

  execSync("npx prisma db push --skip-generate", { stdio: "pipe", env: { ...process.env } });

  return () => {
    execSync(`npx prisma db execute --stdin --url "${base}"`, {
      input: `DROP SCHEMA IF EXISTS "${schema}" CASCADE;`,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });
  };
}
