/**
 * What signed-in people reach when they skip the app and talk to Supabase
 * themselves, with the key every browser has: the Data API, Storage, Realtime.
 *
 *   node scripts/e2e/direct-access.mjs
 *
 * Works on the real project with real sessions: five accounts and two
 * organizations made for this run (@meetingos-test.invalid), removed at the end.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { connect, directUrl, root } from "../db/lib.mjs";

const env = Object.fromEntries(readFileSync(new URL(".env", root), "utf8").split(/\r?\n/).map((line) => /^([A-Z0-9_]+)="?([^"#]*?)"?\s*(#.*)?$/.exec(line)).filter(Boolean).map((m) => [m[1], m[2]]));
const [url, publishable, secret] = [env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, env.SUPABASE_SECRET_KEY];
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, secret, options);
const run = randomBytes(5).toString("hex");
let failures = 0;
const check = (label, ok, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

const db = await connect(directUrl());
const people = {};
const orgs = { A: `t${run}a`, B: `t${run}b` };
const bucket = "meeting-files-preview";
const file = `direct-access/${run}.txt`;
try {
  /* ─── People, organizations and records of this run ──────────────────────── */
  await Promise.all(["a", "b", "c", "boss", "guest"].map(async (name) => {
    const [email, password] = [`da-${run}-${name}@meetingos-test.invalid`, `${randomUUID()}aA1`];
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
    if (error) throw error;
    people[name] = { id: data.user.id, client: createClient(url, publishable, options) };
    const signedIn = await people[name].client.auth.signInWithPassword({ email, password });
    if (signedIn.error) throw signedIn.error;
    people[name].token = signedIn.data.session.access_token;
  }));
  const { a, b, c, boss, guest } = people;
  await db.query("BEGIN");
  await db.query(`INSERT INTO "User" (id, email, name, "updatedAt") SELECT id, id || '@meetingos-test.invalid', 'Test', now() FROM unnest($1::text[]) id ON CONFLICT (id) DO NOTHING`, [Object.values(people).map((p) => p.id)]);
  await db.query(`INSERT INTO "Organization" (id, name, "updatedAt") VALUES ($1, 'Direct access A', now()), ($2, 'Direct access B', now())`, [orgs.A, orgs.B]);
  await db.query(`INSERT INTO "Membership" (id, "userId", "organizationId", role) VALUES ($1||'1',$2,$3,'member'),($1||'2',$4,$3,'member'),($1||'3',$5,$6,'owner'),($1||'4',$7,$3,'admin')`, [run, a.id, orgs.A, b.id, c.id, orgs.B, boss.id]);
  await db.query(`INSERT INTO "MeetingRecord" (id, "organizationId", "userId", title, "updatedAt") VALUES ($1||'ma',$2,$3,'A private',now()),($1||'mb',$4,$5,'B private',now())`, [run, orgs.A, a.id, orgs.B, c.id]);
  await db.query(`INSERT INTO "Notification" (id, "userId", kind, title, body) VALUES ($1||'n',$2,'system','t','b')`, [run, a.id]);
  await db.query("COMMIT");

  /* ─── Data API ───────────────────────────────────────────────────────────── */
  const ids = async (person, table, column = "id") => ((await person.client.from(table).select(column)).data ?? []).map((row) => row[column]);
  const denied = async (label, query) => {
    const { error, data } = await query;
    check(`refused: ${label}`, error?.code === "42501", error?.code ?? `${data?.length ?? 0} rows`);
  };
  const list = (values) => values.sort().join();
  check("A reads their own meeting and no other", list(await ids(a, "MeetingRecord")) === `${run}ma`);
  check("B, a colleague, doesn't read it", (await ids(b, "MeetingRecord")).length === 0);
  check("the admin of A reads it, and nothing of B", list(await ids(boss, "MeetingRecord")) === `${run}ma`);
  check("C reads only their own organization's", list(await ids(c, "MeetingRecord")) === `${run}mb`);
  check("C can't fetch A's meeting by its id", ((await c.client.from("MeetingRecord").select("id").eq("id", `${run}ma`)).data ?? []).length === 0);
  check("somebody in no organization reads no meeting", (await ids(guest, "MeetingRecord")).length === 0);
  check("organizations: only one's own", list(await ids(c, "Organization")) === orgs.B);
  check("members of the other organization stay hidden", (await ids(c, "Membership", "organizationId")).every((id) => id === orgs.B));
  check("profiles: only one's own", list(await ids(c, "User")) === c.id);
  check("notifications: only one's own", (await ids(a, "Notification")).length === 1 && (await ids(b, "Notification")).length === 0);
  await denied("joining another organization", c.client.from("Membership").insert({ id: `${run}x`, userId: c.id, organizationId: orgs.A, role: "owner" }).select());
  await denied("making oneself an owner", a.client.from("Membership").update({ role: "owner" }).eq("userId", a.id).select());
  await denied("creating a meeting with another organization's id", c.client.from("MeetingRecord").insert({ id: `${run}y`, organizationId: orgs.A, userId: c.id, title: "x" }).select());
  await denied("changing another organization's meeting", c.client.from("MeetingRecord").update({ title: "x" }).eq("id", `${run}ma`).select());
  await denied("deleting another organization's meeting", c.client.from("MeetingRecord").delete().eq("id", `${run}ma`).select());
  for (const table of ["Message", "ChatMessage", "Attachment", "MeetingDocument", "MeetingRecording", "Contact", "ProviderConnection", "AuditEvent", "RateLimitBucket"]) await denied(`reading ${table}`, a.client.from(table).select("*").limit(1));
  await denied("reading private preparation notes", a.client.from("MeetingRecord").select("prepNotes"));
  await denied("reading as a visitor", createClient(url, publishable, options).from("MeetingRecord").select("id"));
  const forged = createClient(url, publishable, { ...options, global: { headers: { Authorization: `Bearer ${c.token.slice(0, -6)}AAAAAA` } } });
  check("a changed access token is not accepted", Boolean((await forged.from("MeetingRecord").select("id")).error));
  const left = await db.query(`SELECT title FROM "MeetingRecord" WHERE id = $1`, [`${run}ma`]);
  check("A's meeting is unchanged after all this", left.rows[0]?.title === "A private");

  /* ─── Storage ────────────────────────────────────────────────────────────── */
  if ((await admin.storage.getBucket(bucket)).error) await admin.storage.createBucket(bucket, { public: false });
  const body = Buffer.from("private words");
  check("the server stores a file", !(await admin.storage.from(bucket).upload(file, body)).error);
  const outside = async (address, headers = {}) => (await fetch(address, { headers })).status;
  check("no public address", (await outside(`${url}/storage/v1/object/public/${bucket}/${file}`)) >= 400);
  check("not even for somebody signed in", Boolean((await a.client.storage.from(bucket).download(file)).error));
  check("listing shows nothing", ((await a.client.storage.from(bucket).list("direct-access")).data ?? []).length === 0);
  check("signed-in people can't upload", Boolean((await a.client.storage.from(bucket).upload(`direct-access/${run}-x.txt`, body)).error));
  check("or sign links themselves", Boolean((await a.client.storage.from(bucket).createSignedUrl(file, 60)).error));
  const signed = await admin.storage.from(bucket).createSignedUrl(file, 3);
  const part = await fetch(signed.data.signedUrl, { headers: { Range: "bytes=8-12" } });
  check("a link from the server works, with byte ranges", part.status === 206 && (await part.text()) === "words", String(part.status));
  await new Promise((resolve) => setTimeout(resolve, 4500));
  check("and stops working when it expires", (await outside(signed.data.signedUrl)) >= 400);
  check("a link can't be turned to another file", (await outside(signed.data.signedUrl.replace(`${run}.txt`, "other.txt"))) >= 400);
  await admin.storage.from(bucket).remove([file]);
  check("a deleted file is gone", Boolean((await admin.storage.from(bucket).download(file)).error));

  /* ─── Realtime ───────────────────────────────────────────────────────────── */
  const heard = { a: [], c: [] };
  const topic = (name) => `da-${run}-${name}`;
  const listen = (name) => new Promise((resolve) => {
    people[name].client.channel(topic(name)).on("broadcast", { event: "changed" }, ({ payload }) => heard[name].push(Date.now() - payload.at))
      .subscribe((status) => ["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT"].includes(status) && resolve(status));
  });
  const states = await Promise.all([listen("a"), listen("c")]);
  check("two people subscribe over a real connection", states.every((state) => state === "SUBSCRIBED"), states.join());
  for (let n = 0; n < 5; n += 1) {
    const sent = await fetch(`${url}/realtime/v1/api/broadcast`, { method: "POST", headers: { apikey: secret, "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ topic: topic("a"), event: "changed", payload: { at: Date.now() }, private: false }] }) });
    if (!sent.ok) check("the server sends an event", false, String(sent.status));
  }
  await new Promise((resolve) => setTimeout(resolve, 2500));
  check("the person it is for gets every event, once", heard.a.length === 5, `${heard.a.length} of 5, slowest ${Math.max(...heard.a)} ms`);
  check("nobody else does", heard.c.length === 0);
  await Promise.all([a, c].map((person) => person.client.removeAllChannels()));

  /* ─── Sessions ───────────────────────────────────────────────────────────── */
  const second = createClient(url, publishable, options);
  const { data: again } = await second.auth.refreshSession({ refresh_token: (await b.client.auth.getSession()).data.session.refresh_token });
  check("a session renews", Boolean(again.session) && again.session.access_token !== b.token);
  await second.auth.signOut({ scope: "global" });
  check("and can't be renewed after signing out everywhere", Boolean((await createClient(url, publishable, options).auth.refreshSession({ refresh_token: again.session?.refresh_token ?? "none" })).error));
} catch (error) {
  failures += 1;
  console.log(`FAIL  stopped: ${error.message}`);
} finally {
  await db.query("ROLLBACK").catch(() => undefined);
  await admin.storage.from(bucket).remove([file]).catch(() => undefined);
  await db.query(`DELETE FROM "Organization" WHERE id = ANY($1)`, [Object.values(orgs)]);
  await Promise.all(Object.values(people).map((person) => admin.auth.admin.deleteUser(person.id)));
  const mine = Object.values(people).map((person) => person.id);
  const { rows } = await db.query(`SELECT (SELECT count(*) FROM auth.users WHERE id = ANY($1::uuid[])) + (SELECT count(*) FROM "User" WHERE id = ANY($1::text[])) + (SELECT count(*) FROM "MeetingRecord" WHERE id LIKE $2) + (SELECT count(*) FROM "Organization" WHERE id = ANY($3)) AS n`, [mine, `${run}%`, Object.values(orgs)]);
  check("everything made for this run is gone", Number(rows[0].n) === 0, `${rows[0].n} left`);
  await db.end();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
