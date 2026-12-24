/**
 * Logical backup of the application schema: every table in `public`, the list
 * of applied migrations, and auth user ids/emails/creation times. All tables
 * are read from one snapshot, so the copy is consistent while people work.
 * Written to backups/<timestamp>/ (git-ignored). Use before every migration.
 *
 *   node scripts/db/backup.mjs
 *
 * scripts/db/restore.mjs reads it back. Not included: passwords and sessions
 * (Supabase Auth) and files (Supabase Storage). For production use Supabase's
 * managed backups / PITR in addition to this.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { connect, directUrl, root } from "./lib.mjs";

const client = await connect(directUrl());
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = new URL(`backups/${stamp}/`, root);
mkdirSync(dir, { recursive: true });

await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
const tables = (await client.query("select tablename from pg_tables where schemaname='public' order by 1")).rows.map((r) => r.tablename);
const counts = {};
for (const t of tables) {
  // Postgres writes the JSON itself: no value passes through a JavaScript type or this computer's time zone.
  const { rows } = await client.query(`select coalesce(json_agg(t), '[]')::text as data, count(*)::int as n from public."${t}" t`);
  counts[t] = rows[0].n;
  writeFileSync(new URL(`${t}.json`, dir), rows[0].data);
}
const migrations = tables.includes("_prisma_migrations")
  ? (await client.query(`select migration_name from public."_prisma_migrations" where finished_at is not null and rolled_back_at is null order by 1`)).rows.map((r) => r.migration_name)
  : [];
const auth = (await client.query("select id, email, created_at, email_confirmed_at from auth.users")).rows;
await client.query("COMMIT");
writeFileSync(new URL("auth_users.json", dir), JSON.stringify(auth));
// Written last: a folder without it is a backup that didn't finish.
writeFileSync(new URL("manifest.json", dir), JSON.stringify({ format: 2, takenAt: new Date().toISOString(), migrations, tables: counts, authUsers: auth.length }, null, 2));
await client.end();
const nonEmpty = Object.entries(counts).filter(([, n]) => n > 0);
console.log(`backup ${stamp}: ${tables.length} tables, ${nonEmpty.length} non-empty, ${nonEmpty.reduce((sum, [, n]) => sum + n, 0)} rows, ${migrations.length} migrations, auth users ${auth.length}`);
