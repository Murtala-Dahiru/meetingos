/**
 * Reads a backup made by backup.mjs back into a database.
 *
 *   node scripts/db/restore.mjs <backup folder name>
 *       Rehearsal: restores into a temporary database, compares every row,
 *       applies the migrations that are newer than the backup, drops it.
 *
 *   RESTORE_URL=<session connection string> node scripts/db/restore.mjs <name> --into
 *       The real thing, into another database that has the backup's migrations
 *       and no rows yet. The accounts have to exist in its auth.users first.
 *       Never overwrites: it stops if any table holds something.
 */
import { existsSync, readFileSync } from "node:fs";
import { connect, migrationNames, migrationSql, root, temporaryDatabase } from "./lib.mjs";

const [name, mode] = process.argv.slice(2);
const dir = new URL(`backups/${name}/`, root);
if (!name || /[\\/]|^\.+$/.test(name) || !existsSync(new URL("manifest.json", dir))) {
  console.error("Usage: node scripts/db/restore.mjs <folder in backups/> [--into]");
  process.exit(1);
}
const read = (file) => readFileSync(new URL(file, dir), "utf8");
const manifest = JSON.parse(read("manifest.json"));
if (manifest.format !== 2) {
  console.error("This backup is from before 24 December 2026. Its times were written in the time zone of the computer that made it, so it can't be restored exactly. Take a new one.");
  process.exit(1);
}
const users = JSON.parse(read("auth_users.json"));
const tables = Object.keys(manifest.tables).filter((table) => table !== "_prisma_migrations");
const into = mode === "--into";
if (into && !process.env.RESTORE_URL) {
  console.error("Set RESTORE_URL to the database to restore into.");
  process.exit(1);
}

const temporary = into ? null : await temporaryDatabase();
const db = temporary?.db ?? (await connect(process.env.RESTORE_URL));
let failed = false;
try {
  if (temporary) {
    for (const migration of manifest.migrations) await db.query(migrationSql(migration));
    await db.query("INSERT INTO auth.users (id, email) SELECT id, email FROM json_populate_recordset(null::auth.users, $1)", [JSON.stringify(users.map(({ id, email }) => ({ id, email })))]);
  }
  const present = new Set((await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows.map((row) => row.tablename));
  const missing = tables.filter((table) => !present.has(table));
  if (missing.length > 0) throw new Error(`The target lacks these tables: ${missing.join(", ")}`);
  const filled = (await db.query(tables.map((table) => `SELECT '${table}' AS name WHERE EXISTS (SELECT 1 FROM public."${table}")`).join(" UNION ALL "))).rows;
  if (filled.length > 0) throw new Error(`The target isn't empty: ${filled.map((row) => row.name).join(", ")}. Nothing was changed.`);

  // All or nothing. Foreign keys are put back at the end, which checks every one of them.
  await db.query("BEGIN");
  const keys = (await db.query("SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace")).rows;
  await db.query([...keys.map((key) => `ALTER TABLE ${key.tbl} DROP CONSTRAINT "${key.conname}"`), ...tables.map((table) => `ALTER TABLE public."${table}" DISABLE TRIGGER USER`)].join(";"));
  let rows = 0;
  const different = [];
  for (const table of tables.filter((item) => manifest.tables[item] > 0)) {
    const data = read(`${table}.json`);
    const { rowCount } = await db.query(`INSERT INTO public."${table}" SELECT * FROM json_populate_recordset(null::public."${table}", $1::json)`, [data]);
    rows += rowCount;
    const same = await db.query(
      `SELECT NOT EXISTS (
         (SELECT to_jsonb(t) FROM public."${table}" t EXCEPT ALL SELECT value FROM jsonb_array_elements($1::jsonb))
         UNION ALL (SELECT value FROM jsonb_array_elements($1::jsonb) EXCEPT ALL SELECT to_jsonb(t) FROM public."${table}" t)) AS same`,
      [data],
    );
    if (rowCount !== manifest.tables[table] || !same.rows[0].same) different.push(table);
  }
  if (different.length > 0) throw new Error(`Rows differ from the backup in: ${different.join(", ")}`);
  await db.query([...tables.map((table) => `ALTER TABLE public."${table}" ENABLE TRIGGER USER`), ...keys.map((key) => `ALTER TABLE ${key.tbl} ADD CONSTRAINT "${key.conname}" ${key.def}`)].join(";"));
  await db.query("COMMIT");
  console.log(`PASS  ${rows} rows in ${tables.length} tables restored; every row equals the backup and all ${keys.length} foreign keys hold`);

  if (temporary) {
    const count = async () => Number((await db.query(`SELECT ${tables.map((table) => `(SELECT count(*) FROM public."${table}")`).join(" + ")} AS n`)).rows[0].n);
    for (const migration of migrationNames().filter((item) => !manifest.migrations.includes(item))) {
      const before = await count();
      await db.query(migrationSql(migration));
      const after = await count();
      if (after < before) throw new Error(`${migration} removed ${before - after} rows`);
      console.log(`PASS  newer migration ${migration} runs on this data (${before} rows before, ${after} after)`);
    }
  }
} catch (error) {
  failed = true;
  await db.query("ROLLBACK").catch(() => undefined);
  console.log(`FAIL  ${error.message}`);
} finally {
  if (temporary) console.log((await temporary.drop()) ? "PASS  temporary database removed" : `FAIL  temporary database ${temporary.name} is still there`);
  else await db.end();
}
process.exit(failed ? 1 : 0);
