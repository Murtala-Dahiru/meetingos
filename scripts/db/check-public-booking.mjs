/**
 * Proves the public_booking migration and its rollback in a throwaway schema:
 *   full schema -> rollback -> migration -> must equal prisma/schema.prisma again.
 * Also checks that rows survive, constraints bite and the browser roles are locked out.
 * Never touches `public`.
 *
 *   node scripts/db/check-public-booking.mjs
 */
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const line = read(".env").split(/\r?\n/).find((item) => item.startsWith("DIRECT_URL="));
const url = new URL(line.slice("DIRECT_URL=".length).replace(/^"|"$/g, ""));
const schema = `test_booking_${randomBytes(4).toString("hex")}`;
// Other work may change the file meanwhile; both comparisons use one copy.
const folder = mkdtempSync(path.join(tmpdir(), "booking-check-"));
const model = path.join(folder, "schema.prisma");
copyFileSync(new URL("../../prisma/schema.prisma", import.meta.url), model);

const db = new pg.Client({ host: url.hostname, port: Number(url.port || 5432), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: url.pathname.slice(1), ssl: { rejectUnauthorized: false } });
const checks = [];
const check = (name, ok) => checks.push([ok ? "ok  " : "FAIL", name]);
const refused = async (sql) => db.query(sql).then(() => false, () => true);
const prisma = (args, env = {}) => execSync(`npx prisma ${args}`, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32e6, env: { ...process.env, ...env } });

try {
  const tables = prisma(`migrate diff --from-empty --to-schema-datamodel "${model}" --script`).replace(/^CREATE SCHEMA.*$/m, "");
  const up = read("prisma/migrations/20261224200000_public_booking/migration.sql");
  const down = read("prisma/rollback/public_booking_down.sql");
  if (/\bpublic\./.test([tables, up, down].join("\n").replace(/--.*$/gm, ""))) throw new Error("SQL names the public schema. Refusing.");
  await db.connect();
  await db.query(`CREATE SCHEMA "${schema}"; SET search_path = "${schema}", extensions;`);
  await db.query(tables);
  await db.query(`INSERT INTO "User" (id, email, name, "updatedAt") VALUES ('u', 'u@test.invalid', 'U', now());
    INSERT INTO "MeetingType" (id, "userId", slug, name, "durationMinutes", "guestCanCancel", "updatedAt") VALUES ('a', 'u', 'a', 'A', 30, false, now()), ('b', 'u', 'b', 'B', 30, true, now());`);
  await db.query(down);
  const after = await db.query(`SELECT id, "isActive" FROM "MeetingType" ORDER BY id`);
  check("rollback keeps links and switches off those with limits", JSON.stringify(after.rows) === JSON.stringify([{ id: "a", isActive: false }, { id: "b", isActive: true }]));
  await db.query(up);
  const row = (await db.query(`SELECT "waitingRoom", "guestCanCancel", "guestCanReschedule", "organizationId" FROM "MeetingType" WHERE id = 'b'`)).rows[0];
  check("existing links keep working as before", row.waitingRoom && row.guestCanCancel && row.guestCanReschedule && row.organizationId === null);
  const rls = await db.query(`SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = $1::regnamespace AND relname IN ('SlotHold', 'BookingPolicy')`, [schema]);
  check("row security is on for both new tables", rls.rows.length === 2 && rls.rows.every((item) => item.relrowsecurity));
  check("a hold can't end before it starts", await refused(`INSERT INTO "SlotHold" (id, "organizerUserId", "meetingTypeId", "holderHash", "sourceHash", "startUtc", "endUtc", "expiresAt") VALUES ('h', 'u', 'a', 'x', 'y', now(), now(), now())`));
  await db.query(`GRANT USAGE ON SCHEMA "${schema}" TO anon, authenticated`);
  for (const role of ["anon", "authenticated"]) for (const table of ["SlotHold", "BookingPolicy"]) {
    await db.query("BEGIN");
    await db.query(`SET LOCAL ROLE ${role}`);
    check(`${role} can't read ${table}`, await refused(`SELECT * FROM "${table}"`));
    await db.query("ROLLBACK");
  }
  const target = new URL(url);
  target.searchParams.set("schema", schema);
  const drift = prisma(`migrate diff --from-schema-datasource "${model}" --to-schema-datamodel "${model}" --script`, { DATABASE_URL: target.toString(), DIRECT_URL: target.toString() });
  const left = drift.replace(/^\s*--.*$/gm, "").trim();
  check("migration gives exactly the schema file", left === "");
  if (left) console.log(left.slice(0, 1500));
} catch (error) {
  // Never print an address: it holds the password.
  check(String(error.stderr || error.message).replace(/postgres(ql)?:\/\/\S+/g, "<address>").slice(0, 600), false);
} finally {
  await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => console.log(`Drop ${schema} by hand.`));
  await db.end().catch(() => undefined);
  rmSync(folder, { recursive: true, force: true });
}
for (const [state, name] of checks) console.log(state, name);
process.exitCode = checks.every(([state]) => state === "ok  ") ? 0 : 1;
