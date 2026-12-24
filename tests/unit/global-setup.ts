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
import pg from "pg";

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
  // Races queue up for those connections, and the database can be far away.
  u.searchParams.set("pool_timeout", "60");
  return u.toString();
}

/**
 * One connection, one batch: the same SQL Prisma would run, without a round
 * trip for each of its several hundred statements. Errors are reported without
 * the address, which contains the password.
 */
async function runSql(url: string, sql: string): Promise<void> {
  const u = new URL(url);
  const client = new pg.Client({
    host: u.hostname,
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.slice(1),
    ssl: /^(localhost|127\.0\.0\.1)$/.test(u.hostname) ? undefined : { rejectUnauthorized: false },
  });
  try {
    await client.connect();
    await client.query(sql);
  } catch (error) {
    throw new Error(`Test database: ${error instanceof Error ? error.message : "failed"}`);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export default async function setup() {
  const base = process.env.TEST_DATABASE_URL ?? process.env.DIRECT_URL ?? loadEnv().DIRECT_URL;
  if (!base) throw new Error("Set DIRECT_URL (or TEST_DATABASE_URL) to run database tests.");

  const schema = `test_${randomBytes(6).toString("hex")}`;
  const url = withSchema(base, schema);
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
  process.env.APP_ENCRYPTION_KEY ??= "dGVzdC1vbmx5LWVuY3J5cHRpb24ta2V5LTMyLWJ5dGVzLWR1bW15IQ==";

  // Worked out from the schema file alone; no database is involved.
  const tables = execSync("npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script", {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  }).replace(/^CREATE SCHEMA.*$/m, "");
  // The checks and triggers of these migrations are part of what is tested.
  const guards = ["20261223120000_communicate", "20261224150000_unified_identity", "20261224210000_settings"].map((name) => {
    const migration = readFileSync(path.join(process.cwd(), `prisma/migrations/${name}/migration.sql`), "utf8");
    return migration.slice(migration.indexOf("-- GUARDS START"), migration.indexOf("-- GUARDS END"));
  });
  if (/\bpublic\./.test([tables, ...guards].join("\n").replace(/--.*$/gm, ""))) throw new Error("The test schema's SQL names the public schema. Refusing to run it.");
  // Supabase has these from the start; a plain Postgres on this computer or in CI doesn't.
  if (/^(localhost|127\.0\.0\.1)$/.test(new URL(base).hostname)) {
    await runSql(base, "CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;");
    // Roles belong to the whole server, and another run may be making them too.
    await runSql(base, ["anon", "authenticated", "service_role"].map((role) => `DO $$ BEGIN CREATE ROLE ${role} NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;`).join("\n"));
  }
  await runSql(base, [`CREATE SCHEMA "${schema}"; SET search_path = "${schema}", extensions;`, tables, ...guards].join("\n"));

  return async () => {
    try {
      await runSql(base, `DROP SCHEMA IF EXISTS "${schema}" CASCADE;`);
    } catch {
      console.error(`The test schema ${schema} couldn't be removed. Drop it by hand.`);
    }
  };
}
