/**
 * End-to-end auth + tenant isolation check against a running MeetingOS server
 * and the configured Supabase project.
 *
 *   node scripts/e2e/auth-isolation.mjs http://localhost:3001
 *
 * Creates two throwaway auth users through the admin API (no emails sent),
 * drives the real HTTP endpoints, and deletes both users at the end.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const BASE = process.argv[2] ?? "http://localhost:3001";
const env = Object.fromEntries(
  readFileSync(new URL("../../.env", import.meta.url), "utf8")
    .split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }),
);
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

let failures = 0;
const results = [];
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
      this.last = this.last ?? {}; this.last[name] = attrs.map((a) => a.trim().toLowerCase());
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

const tag = randomBytes(4).toString("hex");
const users = [];
try {
  // --- Registration confirmation path (generateLink: creates user, no email) ---
  const pwA = "Aa1" + randomBytes(9).toString("hex");
  const emailA = `mo-e2e-a-${tag}@meetingos-test.invalid`;
  const link = await admin.auth.admin.generateLink({ type: "signup", email: emailA, password: pwA, options: { data: { name: "E2E User A" } } });
  check("admin generateLink(signup)", !link.error, link.error?.message);
  users.push(link.data.user.id);

  const A = new Jar();
  let r = await call(A, "/api/auth/sign-in", { method: "POST", body: { email: emailA, password: pwA } });
  check("unconfirmed account cannot sign in", r.status === 403 && r.json?.code === "email-not-confirmed", `status ${r.status} ${r.json?.code}`);

  r = await call(A, `/auth/callback?token_hash=${link.data.properties.hashed_token}&type=signup&next=/onboarding`);
  check("confirmation link establishes session", r.status === 307 && r.location?.endsWith("/onboarding"), `${r.status} ${r.location}`);
  const authCookie = [...A.cookies.keys()].find((k) => k.startsWith("sb-"));
  check("auth cookie set", Boolean(authCookie));
  check("auth cookie is HttpOnly", Boolean(authCookie && A.last[authCookie]?.includes("httponly")));

  r = await call(A, "/api/home");
  check("confirmed session reaches protected API", r.status === 200, `status ${r.status}`);

  r = await call(A, "/auth/callback?token_hash=" + link.data.properties.hashed_token + "&type=signup");
  check("confirmation link is single-use", r.location?.includes("link=expired"), r.location ?? "");

  // --- Second, independent account via password sign-in ---
  const pwB = "Bb2" + randomBytes(9).toString("hex");
  const emailB = `mo-e2e-b-${tag}@meetingos-test.invalid`;
  const cb = await admin.auth.admin.createUser({ email: emailB, password: pwB, email_confirm: true, user_metadata: { name: "E2E User B" } });
  users.push(cb.data.user.id);
  const B = new Jar();
  r = await call(B, "/api/auth/sign-in", { method: "POST", body: { email: emailB, password: pwB } });
  check("password sign-in", r.status === 200 && r.json?.ok, `status ${r.status}`);
  r = await call(B, "/api/auth/sign-in", { method: "POST", body: { email: emailB, password: "wrong-password-1" } });
  check("wrong password rejected", r.status === 401);

  // --- Tenant isolation ---
  r = await call(A, "/api/people", { method: "POST", body: { name: "Private Contact of A", emailAddress: `pc-${tag}@example.com` } });
  const contactId = r.json?.contactId ?? r.json?.data?.id ?? r.json?.contact?.id ?? r.json?.id ?? r.json?.data?.contact?.id;
  check("A creates a contact", r.status >= 200 && r.status < 300 && Boolean(contactId), `status ${r.status} ${JSON.stringify(r.json)?.slice(0, 160)}`);
  if (contactId) {
    r = await call(A, `/api/people/${contactId}/sections?section=meetings`);
    check("A reads own contact", r.status === 200, `status ${r.status}`);
    r = await call(B, `/api/people/${contactId}/sections?section=meetings`);
    check("B cannot read A's contact (ID manipulation)", r.status === 404 || r.status === 403, `status ${r.status}`);
    r = await call(B, `/api/people/${contactId}`, { method: "DELETE" });
    check("B cannot delete A's contact", r.status === 404 || r.status === 403, `status ${r.status}`);
    r = await call(B, "/api/people");
    const leaked = JSON.stringify(r.json ?? {}).includes(contactId);
    check("A's contact absent from B's directory", r.status === 200 && !leaked, `status ${r.status}`);
  }

  r = await call(A, "/api/meetings", { method: "POST", body: { kind: "team", title: `E2E meeting ${tag}` } });
  const meetingId = r.json?.data?.id ?? r.json?.meeting?.id ?? r.json?.id ?? r.json?.data?.meetingId;
  check("A creates a meeting", r.status >= 200 && r.status < 300 && Boolean(meetingId), `status ${r.status} ${JSON.stringify(r.json)?.slice(0, 160)}`);
  if (meetingId) {
    r = await call(A, `/api/meetings/${meetingId}/workspace`);
    check("A opens own meeting workspace", r.status === 200, `status ${r.status}`);
    r = await call(B, `/api/meetings/${meetingId}/workspace`);
    check("B denied A's meeting workspace", r.status === 403 || r.status === 404, `status ${r.status}`);
    r = await call(B, `/api/meetings/${meetingId}/passport`);
    check("B denied A's meeting passport", r.status === 403 || r.status === 404, `status ${r.status}`);
  }

  // --- Direct database access with a user's own JWT (PostgREST + RLS) ---
  const anon = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const sB = await anon.auth.signInWithPassword({ email: emailB, password: pwB });
  const userClient = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${sB.data.session.access_token}` } },
  });
  const own = await userClient.from("User").select("id");
  // A server on a preview schema keeps its people there; the Data API only serves `public`, so then there is no row at all.
  const preview = process.argv.includes("--preview");
  check(preview ? "RLS: B sees nobody else's User row" : "RLS: B sees exactly own User row", !own.error && (preview ? own.data.length === 0 : own.data.length === 1 && own.data[0].id === users[1]), own.error?.message ?? `${own.data?.length} rows`);
  const contacts = await userClient.from("Contact").select("id");
  check("RLS: B cannot query Contact table directly", Boolean(contacts.error), contacts.error?.code ?? `${contacts.data?.length} rows`);
  const pureAnon = createClient(env.SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const anonUsers = await pureAnon.from("User").select("id");
  check("RLS: anonymous key cannot read User table", Boolean(anonUsers.error) || anonUsers.data.length === 0);

  // --- Password recovery path (generateLink: no email) ---
  const rec = await admin.auth.admin.generateLink({ type: "recovery", email: emailB });
  const R = new Jar();
  r = await call(R, "/api/auth/reset-password", { method: "POST", body: { password: "Newpass123x" } });
  check("reset without recovery session rejected", r.status === 401);
  r = await call(B, "/api/auth/reset-password", { method: "POST", body: { password: "Newpass123x" } });
  check("ordinary session cannot reset password", r.status === 401, `status ${r.status}`);
  r = await call(R, `/auth/callback?token_hash=${rec.data.properties.hashed_token}&type=recovery&next=/reset-password`);
  check("recovery link lands on reset page", r.location?.endsWith("/reset-password"), r.location ?? "");
  const newPw = "Cc3" + randomBytes(9).toString("hex");
  r = await call(R, "/api/auth/reset-password", { method: "POST", body: { password: newPw } });
  check("recovery session sets new password", r.status === 200 && r.json?.ok, `status ${r.status} ${r.json?.code}`);
  const B2 = new Jar();
  r = await call(B2, "/api/auth/sign-in", { method: "POST", body: { email: emailB, password: pwB } });
  check("old password no longer works", r.status === 401);
  r = await call(B2, "/api/auth/sign-in", { method: "POST", body: { email: emailB, password: newPw } });
  check("new password works", r.status === 200);
  r = await call(B, "/api/home");
  check("other sessions revoked after reset (B's original session)", r.status === 401, `status ${r.status}`);

  // --- Sign-out ---
  r = await call(A, "/api/auth/sign-out", { method: "POST" });
  check("sign-out", r.status === 200);
  r = await call(A, "/api/home");
  check("signed-out session rejected", r.status === 401, `status ${r.status}`);
  r = await call(A, "/home");
  check("signed-out page visit redirects to sign-in", r.status === 307 && r.location?.includes("/sign-in"), r.location ?? "");
} catch (e) {
  check("script error", false, e?.stack?.split("\n").slice(0, 3).join(" | "));
} finally {
  for (const id of users) await admin.auth.admin.deleteUser(id).catch(() => {});
  console.log(results.join("\n"));
  console.log(`\n${results.length - failures}/${results.length} passed; cleaned up ${users.length} test auth users`);
  process.exit(failures ? 1 : 0);
}
