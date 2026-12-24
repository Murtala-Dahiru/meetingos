/**
 * A database for load tests, filled with invented data:
 *
 *   VERIFY_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/postgres node scripts/load/prepare.mjs <people.json>
 *   ... node scripts/load/prepare.mjs --remove <people.json>
 *
 * Makes the database `mos_load` from the migrations, on a server on this
 * computer only: 20,000 people in 1,000 organizations, 80,000 meetings with guests,
 * 200,000 chat messages, 100,000 notifications, 100,000 contacts. Twenty-four of the
 * people get a throwaway sign-in (@meetingos-test.invalid, no email is sent);
 * their cookies go to people.json, and --remove deletes them.
 */
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { connect, directUrl, root } from "../db/lib.mjs";

const NAME = "mos_load";
const base = directUrl();
if (!/^(localhost|127\.0\.0\.1)$/.test(base.hostname)) throw new Error("Load tests only run against a Postgres on this computer. Set VERIFY_DATABASE_URL.");
const env = Object.fromEntries(readFileSync(new URL(".env", root), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const auth = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } }).auth.admin;

if (process.argv[2] === "--remove") {
  const people = JSON.parse(readFileSync(process.argv[3], "utf8"));
  await Promise.all(people.map(({ id }) => auth.deleteUser(id)));
  const admin = await connect(base);
  await admin.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
  await admin.end();
  rmSync(process.argv[3]);
  console.log("removed");
  process.exit(0);
}
const out = process.argv[2];
if (!out) throw new Error("Name a file for the sign-ins.");

const url = new URL(base);
url.pathname = `/${NAME}`;
const admin = await connect(base);
for (const role of ["anon", "authenticated", "service_role"]) await admin.query(`CREATE ROLE ${role} NOLOGIN`).catch(() => undefined);
await admin.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${NAME}`);
await admin.end();
const db = await connect(url);
await db.query(`
  CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
  CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid, not_after timestamptz);
  CREATE TABLE auth.mfa_factors (id uuid PRIMARY KEY, user_id uuid, status text);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
  ALTER DATABASE ${NAME} SET search_path = public, extensions;`);
url.searchParams.set("schema", "public");
execSync("npx prisma migrate deploy", { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() } });
console.log("migrations applied");

const people = [];
for (let n = 1; n <= 24; n += 1) {
  const [email, password] = [`mo-load-${randomBytes(4).toString("hex")}@meetingos-test.invalid`, randomBytes(18).toString("base64url")];
  const { data, error } = await auth.createUser({ email, password, email_confirm: true, user_metadata: { name: `Person ${n}`, onboarding: { completed: true } } });
  if (error) throw error;
  const jar = new Map();
  const client = createServerClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)) } });
  const { data: signed, error: refused } = await client.auth.signInWithPassword({ email, password });
  if (refused) throw refused;
  const session = JSON.parse(Buffer.from(signed.session.access_token.split(".")[1], "base64url")).session_id;
  // Person n is member n of the data below: number 1 of organization n, and so on.
  people.push({ id: data.user.id, email, session, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") });
  writeFileSync(out, JSON.stringify(people));
}
console.log("sign-ins made");

await db.query("SET session_replication_role = replica; SET synchronous_commit = off");
const step = async (what, sql, values) => {
  const start = Date.now();
  const { rowCount } = await db.query(sql, values);
  console.log(`${what}: ${rowCount} rows, ${((Date.now() - start) / 1000).toFixed(1)} s`);
};
await step("people", `INSERT INTO "User" (id, email, name, "emailVerifiedAt", "updatedAt") SELECT coalesce(($1::text[])[n], gen_random_uuid()::text), coalesce(($2::text[])[n], 'p' || n || '@load.invalid'), 'Person ' || n, now(), now() FROM generate_series(1, 20000) n`, [people.map((p) => p.id), people.map((p) => p.email)]);
await db.query(`CREATE TEMP TABLE p AS SELECT id, email, name, split_part(name, ' ', 2)::int AS n FROM "User"; CREATE UNIQUE INDEX ON p (n); ANALYZE p`);
await db.query(`INSERT INTO auth.sessions SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::timestamptz[])`, [people.map((p) => p.session), people.map((p) => p.id), people.map(() => null)]);
await step("organizations", `INSERT INTO "Organization" (id, name, "updatedAt") SELECT 'o' || n, 'Organization ' || n, now() FROM generate_series(1, 1000) n`);
await step("memberships", `INSERT INTO "Membership" (id, "userId", "organizationId", role) SELECT 'm' || n, id, 'o' || (n - 1) % 1000 + 1, CASE WHEN n <= 1000 THEN 'owner' ELSE 'member' END FROM p`);
await step("meetings", `INSERT INTO "MeetingRecord" (id, "organizationId", "userId", title, status, "scheduledStartUtc", "updatedAt") SELECT 'r' || k, 'o' || (p.n - 1) % 1000 + 1, p.id, 'Meeting ' || k, CASE WHEN k % 10 < 8 THEN 'completed' ELSE 'scheduled' END, now() + ((k / 20000 - 3) * 5 + 1) * interval '1 day', now() FROM generate_series(1, 80000) k JOIN p ON p.n = k % 20000 + 1`);
await step("events", `INSERT INTO "CalendarEvent" (id, "orgId", "ownerUserId", title, "startUtc", "endUtc", "updatedAt") SELECT 'e' || substr(id, 2), "organizationId", "userId", title, "scheduledStartUtc", "scheduledStartUtc" + interval '30 minutes', now() FROM "MeetingRecord"`);
await db.query(`UPDATE "MeetingRecord" SET "calendarEventId" = 'e' || substr(id, 2)`);
await step("guests", `INSERT INTO "EventParticipant" (id, "eventId", "emailAddress", name, rsvp) SELECT 'g' || k || '-' || a, 'e' || k, p.email, p.name, 'accepted' FROM generate_series(1, 80000) k CROSS JOIN generate_series(1, 3) a JOIN p ON p.n = (k % 20000 + a * 1000) % 20000 + 1`);
await step("rooms", `INSERT INTO "MeetingRoom" (id, "meetingRecordId", "providerRoomId", "updatedAt") SELECT 'room' || k, 'r' || k, 'pr' || k, now() FROM generate_series(1, 80000) k`);
await step("invitations", `INSERT INTO "MeetingInvitation" (id, "meetingRecordId", email, status, "invitedByUserId", "updatedAt") SELECT 'i' || k || '-' || a, 'r' || k, p.email, 'accepted', o.id, now() FROM generate_series(1, 80000) k CROSS JOIN generate_series(1, 2) a JOIN p o ON o.n = k % 20000 + 1 JOIN p ON p.n = (k % 20000 + a * 1000) % 20000 + 1`);
await step("conversations", `INSERT INTO "ChatConversation" (id, "organizationId", kind, visibility, name, "nameKey", "lastSeq", revision, "updatedAt") SELECT 'c' || o || '-' || c, 'o' || o, 'channel', 'public', 'channel ' || c, 'channel ' || c, 40, 40, now() FROM generate_series(1, 1000) o CROSS JOIN generate_series(1, 5) c`);
await step("members", `INSERT INTO "ChatMember" (id, "conversationId", "userId", "lastReadSeq") SELECT 'cm' || p.n || '-' || c, 'c' || (p.n - 1) % 1000 + 1 || '-' || c, p.id, 35 FROM p CROSS JOIN generate_series(1, 5) c`);
await step("messages", `INSERT INTO "ChatMessage" (id, "conversationId", "senderId", "senderName", body, "clientId", seq, "anchorSeq", revision, "createdAt") SELECT 'x' || o || '-' || c || '-' || s, 'c' || o || '-' || c, p.id, p.name, 'Message ' || s || ' about the plan for next week', gen_random_uuid()::text, s, s, s, now() - (40 - s) * interval '1 hour' FROM generate_series(1, 1000) o CROSS JOIN generate_series(1, 5) c CROSS JOIN generate_series(1, 40) s JOIN p ON p.n = (s % 20) * 1000 + o`);
await step("notifications", `INSERT INTO "Notification" (id, "userId", kind, title, "readAt", "createdAt") SELECT 'n' || p.n || '-' || k, p.id, 'mention', 'Notice ' || k, CASE WHEN k > 5 THEN now() END, now() - k * interval '5 hours' FROM p CROSS JOIN generate_series(1, 5) k`);
await step("contacts", `INSERT INTO "Contact" (id, "userId", "emailAddress", name, "updatedAt") SELECT 'k' || p.n || '-' || k, p.id, 'c' || k || '@customer.invalid', 'Customer ' || k, now() FROM p CROSS JOIN generate_series(1, 5) k`);
await db.query("RESET session_replication_role");
await db.query("ANALYZE");
console.log((await db.query("SELECT pg_size_pretty(pg_database_size(current_database())) AS size")).rows[0].size);
await db.end();
