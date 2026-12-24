/**
 * End-to-end organization tenancy test against a running MeetingOS server and
 * the configured Supabase project.
 *
 *   node scripts/e2e/tenancy.mjs http://localhost:3001
 *
 * Creates five throwaway confirmed users through the admin API (no emails are
 * sent), two organizations, drives the real HTTP API, queries the Data API with
 * each user's own JWT (RLS), probes the database tenant guards directly, then
 * deletes everything it created.
 *
 * For a server on a preview schema (scripts/dev-isolated.mjs) add
 * `--schema preview_<name>`. The Data API only serves `public`, so the checks
 * that somebody CAN read their own rows through it are then reported as skipped.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const BASE = process.argv[2] ?? "http://localhost:3001";
const env = Object.fromEntries(
  readFileSync(new URL("../../.env", import.meta.url), "utf8")
    .split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }),
);
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const db = new pg.Client({ connectionString: env.DIRECT_URL, ssl: { rejectUnauthorized: false } });
// A dropped connection fails the checks that need it instead of ending the run without a result.
db.on("error", () => {});

const schema = process.argv.includes("--schema") ? process.argv[process.argv.indexOf("--schema") + 1] : "";
if (schema && !/^preview_[a-z0-9_]+$/.test(schema)) throw new Error("--schema takes a preview_<name> schema");

let failures = 0;
let skipped = 0;
const results = [];
/** For what only a server on the `public` schema can show. */
const checkLive = (name, ok, detail) => {
  if (!schema) return check(name, ok, detail);
  skipped++;
  results.push(`SKIP  ${name}`);
};
function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  if (!ok) failures++;
}

class Jar {
  cookies = new Map();
  absorb(res) {
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i).trim(), value = pair.slice(i + 1);
      if (!value || attrs.some((a) => /max-age=0/i.test(a))) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "); }
}

async function call(jar, path, { method = "GET", body } = {}) {
  const res = await fetch(BASE + path, {
    method, redirect: "manual",
    headers: { cookie: jar.header(), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  jar.absorb(res);
  let json = null; try { json = await res.clone().json(); } catch {}
  return { status: res.status, json, location: res.headers.get("location") };
}

const tag = randomBytes(3).toString("hex");
const U = {};
const createdOrgs = [];

async function mkUser(key) {
  const email = `mo-ten-${key}-${tag}@meetingos-test.invalid`.toLowerCase();
  const password = "Tn7" + randomBytes(9).toString("hex");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: `E2E ${key}` } });
  if (error) throw error;
  const jar = new Jar();
  const r = await call(jar, "/api/auth/sign-in", { method: "POST", body: { email, password } });
  if (r.status !== 200) throw new Error(`sign-in ${key}: ${r.status}`);
  const client = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const s = await client.auth.signInWithPassword({ email, password });
  const rls = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.data.session.access_token}` } },
  });
  U[key] = { id: data.user.id, email, jar, rls };
  return U[key];
}

const tokenOf = (url) => url.split("/invite/")[1];

try {
  await db.connect();
  if (schema) await db.query(`set search_path to "${schema}"`);
  for (const k of ["ownerA", "adminA", "memberA", "ownerB", "outsider"]) await mkUser(k);
  check("five confirmed users signed in", Object.keys(U).length === 5);

  // ── Organizations ─────────────────────────────────────────────────────────
  let r = await call(U.ownerA.jar, "/api/orgs", { method: "POST", body: { name: `E2E Org A ${tag}` } });
  const orgA = r.json?.data?.id; createdOrgs.push([U.ownerA, orgA, `E2E Org A ${tag}`]);
  check("owner A creates organization A", r.status === 201 && Boolean(orgA), `status ${r.status}`);
  r = await call(U.ownerB.jar, "/api/orgs", { method: "POST", body: { name: `E2E Org B ${tag}` } });
  const orgB = r.json?.data?.id; createdOrgs.push([U.ownerB, orgB, `E2E Org B ${tag}`]);
  check("owner B creates organization B", r.status === 201 && Boolean(orgB));
  r = await call(U.ownerA.jar, "/api/orgs");
  check("creating an org makes it active", r.json?.data?.active?.id === orgA && r.json?.data?.active?.role === "owner");

  // ── Invitations ───────────────────────────────────────────────────────────
  r = await call(U.ownerA.jar, `/api/orgs/${orgA}/invitations`, { method: "POST", body: { email: U.adminA.email, role: "admin" } });
  const tAdmin = tokenOf(r.json?.data?.inviteUrl ?? "");
  check("owner invites an admin (link returned, delivery=manual)", r.status === 201 && Boolean(tAdmin) && r.json?.data?.delivery === "manual");
  r = await call(U.ownerA.jar, `/api/orgs/${orgA}/invitations`, { method: "POST", body: { email: U.memberA.email, role: "member" } });
  const tMember = tokenOf(r.json?.data?.inviteUrl ?? "");

  r = await call(U.ownerB.jar, "/api/invitations/accept", { method: "POST", body: { token: tMember } });
  check("invitation cannot be accepted by a different account", r.status === 403, `status ${r.status}`);
  r = await call(U.adminA.jar, "/api/invitations/accept", { method: "POST", body: { token: tAdmin } });
  check("admin accepts invitation", r.status === 200 && r.json?.data?.organizationId === orgA);
  r = await call(U.adminA.jar, "/api/invitations/accept", { method: "POST", body: { token: tAdmin } });
  check("invitation is single use", r.status === 410, `status ${r.status}`);
  r = await call(U.memberA.jar, "/api/invitations/accept", { method: "POST", body: { token: tMember } });
  check("member accepts invitation and is switched to org A", r.status === 200);
  r = await call(U.memberA.jar, "/api/orgs");
  check("member's active org is A with role member", r.json?.data?.active?.id === orgA && r.json?.data?.active?.role === "member");

  // Expiry
  r = await call(U.ownerA.jar, `/api/orgs/${orgA}/invitations`, { method: "POST", body: { email: U.outsider.email, role: "member" } });
  const tExpired = tokenOf(r.json?.data?.inviteUrl ?? "");
  await db.query(`update "OrganizationInvitation" set "expiresAt" = now() - interval '1 minute' where id = $1`, [r.json?.data?.invitation?.id]);
  r = await call(U.outsider.jar, "/api/invitations/accept", { method: "POST", body: { token: tExpired } });
  check("expired invitation is refused", r.status === 410, `status ${r.status}`);
  r = await call(U.outsider.jar, "/api/invitations/accept", { method: "POST", body: { token: "x".repeat(43) } });
  check("forged token is refused", r.status === 404);

  // ── Role-based authorization over HTTP ────────────────────────────────────
  r = await call(U.memberA.jar, `/api/orgs/${orgA}/invitations`, { method: "POST", body: { email: "x@meetingos-test.invalid", role: "member" } });
  check("member cannot invite", r.status === 403);
  r = await call(U.adminA.jar, `/api/orgs/${orgA}/invitations`, { method: "POST", body: { email: "y@meetingos-test.invalid", role: "owner" } });
  check("admin cannot invite an owner", r.status === 403);
  r = await call(U.memberA.jar, `/api/orgs/${orgA}/members/${U.memberA.id}`, { method: "PATCH", body: { role: "owner" } });
  check("member cannot promote self", r.status === 403);
  r = await call(U.adminA.jar, `/api/orgs/${orgA}/members/${U.ownerA.id}`, { method: "PATCH", body: { role: "member" } });
  check("admin cannot demote the owner", r.status === 403);
  r = await call(U.ownerA.jar, `/api/orgs/${orgA}/members/${U.ownerA.id}`, { method: "DELETE" });
  check("last owner cannot leave", r.status === 409);
  r = await call(U.memberA.jar, `/api/orgs/${orgA}/audit`);
  check("member cannot read the org audit log", r.status === 403);
  r = await call(U.ownerA.jar, `/api/orgs/${orgA}/audit`);
  check("owner reads the org audit log", r.status === 200 && r.json?.data?.length > 0);

  // ── Cross-organization access over HTTP ───────────────────────────────────
  r = await call(U.ownerB.jar, `/api/orgs/${orgA}/members`);
  check("other org's owner cannot list members", r.status === 404);
  r = await call(U.ownerB.jar, `/api/orgs/${orgA}`, { method: "PATCH", body: { name: "Hijacked" } });
  check("other org's owner cannot rename", r.status === 404);
  r = await call(U.ownerB.jar, `/api/orgs/${orgA}/members/${U.memberA.id}`, { method: "DELETE" });
  check("other org's owner cannot remove members", r.status === 404);
  r = await call(U.ownerB.jar, `/api/orgs/${orgA}`, { method: "DELETE", body: { confirmName: `E2E Org A ${tag}` } });
  check("other org's owner cannot delete the org", r.status === 404);
  r = await call(U.ownerB.jar, "/api/orgs/active", { method: "POST", body: { organizationId: orgA } });
  check("cannot switch into an org you don't belong to", r.status === 404);
  // Tampered active-org cookie is ignored.
  U.outsider.jar.cookies.set("mo_active_org", orgA);
  r = await call(U.outsider.jar, "/api/orgs");
  check("forged active-org cookie falls back to own workspace", r.json?.data?.active?.id !== orgA && r.json?.data?.active?.personal === true);

  // ── Tenant-owned meetings ─────────────────────────────────────────────────
  r = await call(U.memberA.jar, "/api/meetings", { method: "POST", body: { title: `E2E A meeting ${tag}` } });
  const meetingA = r.json?.meeting?.id;
  const row = (await db.query(`select "organizationId" from "MeetingRecord" where id = $1`, [meetingA])).rows[0];
  check("new meeting belongs to the active organization", row?.organizationId === orgA);
  r = await call(U.memberA.jar, `/api/meetings/${meetingA}/workspace`);
  check("organizer opens the workspace", r.status === 200);
  r = await call(U.ownerA.jar, `/api/meetings/${meetingA}/workspace`);
  check("org owner has access (org admin authority)", r.status === 200);
  r = await call(U.ownerB.jar, `/api/meetings/${meetingA}/workspace`);
  check("other org's owner is denied the workspace", r.status === 403);
  r = await call(U.outsider.jar, `/api/meetings/${meetingA}/passport`);
  check("outsider is denied the passport", r.status === 403);

  // ── Direct database access with each user's JWT (RLS) ─────────────────────
  let q = await U.memberA.rls.from("Organization").select("id");
  const visibleOrgs = (q.data ?? []).map((o) => o.id);
  checkLive("RLS: member sees own orgs only (A + personal)", !q.error && visibleOrgs.includes(orgA) && !visibleOrgs.includes(orgB) && visibleOrgs.length === 2, `${visibleOrgs.length} rows`);
  q = await U.memberA.rls.from("Membership").select("organizationId");
  check("RLS: memberships of other orgs invisible", !q.error && (q.data ?? []).every((m) => m.organizationId !== orgB));
  q = await U.ownerB.rls.from("MeetingRecord").select("id").eq("id", meetingA);
  check("RLS: other org cannot read the meeting", !q.error && q.data.length === 0);
  q = await U.ownerA.rls.from("MeetingRecord").select("id,title").eq("id", meetingA);
  checkLive("RLS: org owner can read the meeting", !q.error && q.data.length === 1);
  q = await U.memberA.rls.from("MeetingRecord").select("id").eq("id", meetingA);
  checkLive("RLS: organizer can read own meeting", !q.error && q.data.length === 1);
  q = await U.memberA.rls.from("MeetingRecord").select("prepNotes").eq("id", meetingA);
  check("RLS: private prepNotes column not readable", Boolean(q.error));
  q = await U.memberA.rls.from("OrganizationInvitation").select("id");
  check("RLS: members cannot read invitations", !q.error && q.data.length === 0);
  q = await U.adminA.rls.from("OrganizationInvitation").select("id,email");
  checkLive("RLS: admins read their org's invitations", !q.error && q.data.length >= 1);
  q = await U.adminA.rls.from("OrganizationInvitation").select("tokenHash");
  check("RLS: token hash column never readable", Boolean(q.error));
  q = await U.ownerB.rls.from("OrganizationInvitation").select("id").eq("organizationId", orgA);
  check("RLS: other org's admin sees no invitations", !q.error && q.data.length === 0);
  // Writes are never granted to API roles.
  q = await U.memberA.rls.from("Membership").update({ role: "owner" }).eq("organizationId", orgA).select();
  check("RLS: member cannot escalate role by direct update", Boolean(q.error) || (q.data ?? []).length === 0);
  q = await U.ownerB.rls.from("Membership").insert({ id: `x${tag}`, userId: U.ownerB.id, organizationId: orgA, role: "owner" });
  check("RLS: cannot insert membership into another org", Boolean(q.error));
  q = await U.ownerB.rls.from("MeetingRecord").delete().eq("id", meetingA).select();
  check("RLS: cannot delete another org's meeting", Boolean(q.error) || (q.data ?? []).length === 0);
  q = await U.ownerB.rls.from("Organization").update({ name: "pwned" }).eq("id", orgA).select();
  check("RLS: cannot rename another org directly", Boolean(q.error) || (q.data ?? []).length === 0);
  const stillThere = (await db.query(`select name from "Organization" where id = $1`, [orgA])).rows[0]?.name;
  check("org A unchanged after direct attacks", stillThere === `E2E Org A ${tag}`);
  const roleNow = (await db.query(`select role from "Membership" where "organizationId" = $1 and "userId" = $2`, [orgA, U.memberA.id])).rows[0]?.role;
  check("member role unchanged after direct attacks", roleNow === "member");

  // ── Database tenant guards (bypassing the application entirely) ──────────
  async function expectViolation(name, sql, params) {
    try { await db.query(sql, params); check(name, false, "write succeeded"); }
    catch (e) { check(name, /tenant_violation/.test(e.message), e.message.slice(0, 90)); }
  }
  await expectViolation("guard: meeting in an org its organizer doesn't belong to",
    `insert into "MeetingRecord"(id,"organizationId","userId",title,"updatedAt") values ($1,$2,$3,'x',now())`, [`g1${tag}`, orgB, U.memberA.id]);
  await expectViolation("guard: moving a meeting to another org",
    `update "MeetingRecord" set "organizationId" = $1 where id = $2`, [orgB, meetingA]);
  const personalB = (await db.query(`select o.id from "Organization" o join "Membership" m on m."organizationId"=o.id where o.personal and m."userId"=$1`, [U.ownerB.id])).rows[0]?.id;
  await expectViolation("guard: joining someone's personal workspace",
    `insert into "Membership"(id,"userId","organizationId",role) values ($1,$2,$3,'member')`, [`g2${tag}`, U.memberA.id, personalB]);
  try {
    await db.query(`update "Membership" set role = 'superadmin' where "organizationId" = $1 and "userId" = $2`, [orgA, U.memberA.id]);
    check("constraint: unknown roles rejected", false);
  } catch (e) { check("constraint: unknown roles rejected", /Membership_role_check/.test(e.message)); }

  // ── Role change and membership revocation ─────────────────────────────────
  r = await call(U.ownerA.jar, `/api/orgs/${orgA}/members/${U.adminA.id}`, { method: "PATCH", body: { role: "member" } });
  check("owner demotes admin", r.status === 200);
  r = await call(U.adminA.jar, `/api/orgs/${orgA}/invitations`, { method: "POST", body: { email: "z@meetingos-test.invalid", role: "member" } });
  check("demoted admin immediately loses invite rights", r.status === 403);
  r = await call(U.ownerA.jar, `/api/orgs/${orgA}/members/${U.adminA.id}`, { method: "PATCH", body: { role: "admin" } });

  r = await call(U.adminA.jar, `/api/orgs/${orgA}/members/${U.memberA.id}`, { method: "DELETE" });
  check("admin removes member", r.status === 200);
  r = await call(U.memberA.jar, `/api/meetings/${meetingA}/workspace`);
  check("revoked: organizer loses access to org meeting", r.status === 403, `status ${r.status}`);
  r = await call(U.memberA.jar, "/api/orgs");
  check("revoked: org gone from memberships, active falls back", !(r.json?.data?.memberships ?? []).some((m) => m.organizationId === orgA) && r.json?.data?.active?.id !== orgA);
  r = await call(U.memberA.jar, "/api/orgs/active", { method: "POST", body: { organizationId: orgA } });
  check("revoked: cannot switch back", r.status === 404);
  q = await U.memberA.rls.from("MeetingRecord").select("id").eq("id", meetingA);
  check("revoked: RLS hides the meeting immediately", !q.error && q.data.length === 0);
  q = await U.memberA.rls.from("Organization").select("id").eq("id", orgA);
  check("revoked: RLS hides the organization", !q.error && q.data.length === 0);
  r = await call(U.ownerA.jar, `/api/meetings/${meetingA}/workspace`);
  check("organization keeps the departed member's meeting", r.status === 200);

  // ── Leave ─────────────────────────────────────────────────────────────────
  r = await call(U.adminA.jar, `/api/orgs/${orgA}/members/${U.adminA.id}`, { method: "DELETE" });
  check("admin can leave", r.status === 200);
} catch (e) {
  check("script error", false, e?.stack?.split("\n").slice(0, 3).join(" | "));
} finally {
  for (const [owner, id, name] of createdOrgs) {
    if (!id) continue;
    const r = await call(owner.jar, `/api/orgs/${id}`, { method: "DELETE", body: { confirmName: name } }).catch(() => null);
    if (r?.status !== 200) check(`cleanup: owner deletes ${name}`, false, `status ${r?.status}`);
  }
  for (const u of Object.values(U)) await admin.auth.admin.deleteUser(u.id).catch(() => {});
  try {
    // Deleting an account at Supabase clears its rows in `public` only.
    if (schema) await db.query(`delete from "User" where email like $1`, [`%-${tag}@meetingos-test.invalid`]);
    const left = (await db.query(`select count(*)::int n from "User" where email like $1`, [`%-${tag}@meetingos-test.invalid`])).rows[0].n;
    const orgsLeft = (await db.query(`select count(*)::int n from "Organization" where name like $1`, [`%${tag}`])).rows[0].n;
    check("cleanup: no users or orgs left behind", left === 0 && orgsLeft === 0, `users ${left}, orgs ${orgsLeft}`);
    await db.end();
  } catch (e) {
    check("cleanup: verified in the database", false, e.message);
  }
  console.log(results.join("\n"));
  console.log(`\n${results.length - failures - skipped}/${results.length - skipped} passed${skipped ? `, ${skipped} skipped` : ""}`);
  process.exit(failures ? 1 : 0);
}
