/**
 * Proves that an empty database can be built from prisma/migrations alone, and
 * that the access rules in them hold. Works in a database of its own that is
 * created and dropped here; `public` of the real database is never used.
 *
 *   node scripts/db/verify-migrations.mjs            build, compare, test, drop
 *   node scripts/db/verify-migrations.mjs --keep     leave it, and say its name
 *
 * Supabase's `auth` schema is stood in for by two tables and auth.uid().
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { migrationNames, migrationSql, root, temporaryDatabase } from "./lib.mjs";

let failures = 0;
const check = (label, ok, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

const { name, url: target, db, drop } = await temporaryDatabase();
try {
  // Each file is one batch, in the order Prisma applies them.
  for (const file of migrationNames()) {
    try {
      await db.query(migrationSql(file));
      check(`migration ${file}`, true);
    } catch (error) {
      check(`migration ${file}`, false, error.message);
      throw new Error("The migrations don't build an empty database.");
    }
  }

  const env = { ...process.env, DATABASE_URL: target.toString(), DIRECT_URL: target.toString() };
  const prisma = fileURLToPath(new URL("node_modules/prisma/build/index.js", root));
  const drift = execFileSync(process.execPath, [prisma, "migrate", "diff", "--from-schema-datasource", "prisma/schema.prisma", "--to-schema-datamodel", "prisma/schema.prisma", "--script"], { cwd: fileURLToPath(root), env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const statements = drift.split(";").map((part) => part.replace(/--.*$/gm, "").trim()).filter(Boolean);
  const unexpected = statements.filter((statement) => !/^DROP INDEX .*_trgm_idx"?$/.test(statement));
  check("tables equal prisma/schema.prisma", unexpected.length === 0, unexpected.length ? unexpected.slice(0, 5).join(" | ") : `${statements.length} search indexes exist only in SQL, as intended`);

  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const open = await rows("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity");
  check("row-level security on every table", open.length === 0, open.map((row) => row.tablename).join(", "));

  /* ─── What a signed-in person reaches directly ──────────────────────────── */
  const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const [a, b, c, boss] = [id(1), id(2), id(3), id(4)];
  await db.query(`INSERT INTO auth.users (id, email) SELECT unnest($1::uuid[]), 'x'`, [[a, b, c, boss]]);
  await db.query(`INSERT INTO "User" (id, email, name, "updatedAt") SELECT u, u || '@t.invalid', 'T', now() FROM unnest($1::text[]) u`, [[a, b, c, boss]]);
  await db.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ('orgA','A',now()),('orgB','B',now())`).catch(async () => db.query(`INSERT INTO "Organization" (id, name) VALUES ('orgA','A'),('orgB','B')`));
  await db.query(`INSERT INTO "Membership" (id, "userId", "organizationId", role) VALUES ('m1',$1,'orgA','member'),('m2',$2,'orgA','member'),('m3',$3,'orgB','owner'),('m4',$4,'orgA','admin')`, [a, b, c, boss]);
  await db.query(`INSERT INTO "MeetingRecord" (id, "organizationId", "userId", title, "updatedAt") VALUES ('meetA','orgA',$1,'private',now())`, [a]);
  await db.query(`INSERT INTO "Notification" (id, "userId", kind, title, body) VALUES ('n1',$1,'system','t','b')`, [a]);

  const names = (await rows("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).map((row) => row.tablename);
  /** Runs one statement as an API role; the transaction never commits. */
  const as = async (role, sub, sql) => {
    await db.query("BEGIN");
    try {
      await db.query(`SELECT set_config('request.jwt.claims', $1, true)`, [sub ? JSON.stringify({ sub, role }) : ""]);
      await db.query(`SET LOCAL ROLE ${role}`);
      const result = await db.query(sql);
      return { count: result.rowCount, rows: result.rows };
    } catch (error) {
      return { denied: error.code === "42501", error: error.message };
    } finally {
      await db.query("ROLLBACK");
    }
  };
  // One round trip for all tables: has_table_privilege says what each role may even try.
  const rights = await rows(`SELECT r.role, t.tablename, p.kind FROM unnest(ARRAY['anon','authenticated']) r(role) CROSS JOIN pg_tables t CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p(kind)
    WHERE t.schemaname = 'public' AND (has_table_privilege(r.role, format('public.%I', t.tablename), p.kind) OR (p.kind IN ('SELECT','INSERT','UPDATE') AND has_any_column_privilege(r.role, format('public.%I', t.tablename), p.kind)))`);
  check(`visitors have no rights on any of ${names.length} tables`, !rights.some((row) => row.role === "anon"));
  check("signed-in people have no direct write rights", !rights.some((row) => row.role === "authenticated" && row.kind !== "SELECT"), rights.filter((row) => row.kind !== "SELECT").map((row) => `${row.tablename} ${row.kind}`).join(", "));
  const readable = rights.filter((row) => row.role === "authenticated").map((row) => row.tablename).sort();
  const expected = ["CalendarEvent", "MeetingRecord", "Membership", "Notification", "Organization", "OrganizationInvitation", "User"];
  check("signed-in people can read only the seven intended tables", JSON.stringify(readable) === JSON.stringify(expected), readable.join(", "));

  const sees = async (label, sub, sql, count) => {
    const result = await as("authenticated", sub, sql);
    check(label, result.count === count, result.error ?? `${result.count} rows`);
  };
  await sees("organizer reads their own meeting", a, `SELECT id FROM "MeetingRecord"`, 1);
  await sees("a colleague doesn't read it", b, `SELECT id FROM "MeetingRecord"`, 0);
  await sees("the organization's admin does", boss, `SELECT id FROM "MeetingRecord"`, 1);
  await sees("another organization doesn't", c, `SELECT id FROM "MeetingRecord" WHERE id = 'meetA'`, 0);
  await sees("notifications: own only", a, `SELECT id FROM "Notification"`, 1);
  await sees("notifications: not a colleague's", b, `SELECT id FROM "Notification"`, 0);
  await sees("profiles: own row only", a, `SELECT id FROM "User"`, 1);
  await sees("members of the other organization stay hidden", c, `SELECT id FROM "Membership"`, 1);
  for (const [label, sql] of [
    ["insert into another organization", `INSERT INTO "Membership" (id, "userId", "organizationId", role) VALUES ('x','${c}','orgA','owner')`],
    ["raise one's own role", `UPDATE "Membership" SET role = 'owner'`],
    ["delete a meeting", `DELETE FROM "MeetingRecord"`],
    ["read private preparation notes", `SELECT "prepNotes" FROM "MeetingRecord"`],
    ["read invitation token hashes", `SELECT "tokenHash" FROM "OrganizationInvitation"`],
    ["read somebody's mail", `SELECT id FROM "Message"`],
    ["read chat messages", `SELECT id FROM "ChatMessage"`],
    ["read provider tokens", `SELECT id FROM "ProviderConnection"`],
  ]) check(`refused: ${label}`, (await as("authenticated", c, sql)).denied === true);
  const guard = await db.query(`INSERT INTO "MeetingRecord" (id, "organizationId", "userId", title, "updatedAt") VALUES ('bad','orgB',$1,'x',now())`, [a]).then(() => "saved", (error) => error.message);
  check("the server itself can't put a meeting into a foreign organization", /tenant_violation/.test(guard), guard);

  await db.query("DELETE FROM auth.users WHERE id = $1", [c]);
  check("deleting an account removes its profile", (await rows(`SELECT 1 FROM "User" WHERE id = $1`, [c])).length === 0);
} catch (error) {
  failures += 1;
  console.log(`FAIL  ${error.message}`);
} finally {
  if (process.argv.includes("--keep")) {
    console.log(`kept: ${name}`);
    await db.end();
  } else check("temporary database removed", await drop());
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
