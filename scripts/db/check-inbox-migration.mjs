/**
 * Applies the baseline and the Inbox migration to a throwaway schema inside a
 * transaction that is always rolled back. Application tables are not touched.
 *
 *   node scripts/db/check-inbox-migration.mjs
 */
import { readFileSync } from "node:fs";
import pg from "pg";

const root = new URL("../../", import.meta.url);
const url = /^DIRECT_URL="?([^"\r\n]+)/m.exec(readFileSync(new URL(".env", root), "utf8"))[1];
const sql = (name) => readFileSync(new URL(`prisma/migrations/${name}/migration.sql`, root), "utf8");
const baseline = sql("20261222000000_postgres_baseline").replace(/^CREATE SCHEMA.*$/m, "");
if (/\bpublic\b/i.test(baseline.replace(/--.*$/gm, ""))) throw new Error("The baseline names the public schema; not safe to run here.");

const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query("BEGIN; SET LOCAL lock_timeout = '3s'; CREATE SCHEMA inbox_migration_check; SET LOCAL search_path = inbox_migration_check");
  await db.query(baseline);
  await db.query(sql("20261222020000_inbox_provider_foundation"));
  const { rows } = await db.query(`
    SELECT c.relname AS name, c.relkind AS kind, c.relrowsecurity AS rls
    FROM pg_class c WHERE c.relnamespace = 'inbox_migration_check'::regnamespace
      AND (c.relname IN ('OAuthState', 'ProviderEvent') OR c.relname LIKE '%_trgm_idx')`);
  const secured = rows.filter((row) => row.kind === "r" && row.rls).length;
  const indexes = rows.filter((row) => row.kind === "i").length;
  if (secured !== 2 || indexes !== 4) throw new Error(`Unexpected result: ${JSON.stringify(rows)}`);
  console.log("migration applies cleanly: 2 new tables with RLS, 4 search indexes");
} finally {
  await db.query("ROLLBACK");
  const { rows } = await db.query("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'inbox_migration_check'");
  console.log(`rolled back, leftovers: ${rows[0].n}`);
  await db.end();
}
