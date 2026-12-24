/**
 * End-to-end checks of what the app rests on, against a running server:
 * health, security headers, every API route without a sign-in, shared rate
 * limits, private meeting files, and how long the main requests take.
 *
 *   node scripts/e2e/infrastructure.mjs http://localhost:3013 [--timings]
 *
 * Three throwaway accounts (@meetingos-test.invalid) and two organizations are
 * made through the real API and removed at the end.
 */
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const BASE = process.argv[2];
if (!BASE) throw new Error("Usage: node scripts/e2e/infrastructure.mjs <baseUrl> [--timings]");
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).map((line) => /^([A-Z0-9_]+)="?([^"#]*?)"?\s*(#.*)?$/.exec(line)).filter(Boolean).map((m) => [m[1], m[2]]));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const tag = randomBytes(4).toString("hex");
let failures = 0;
const check = (label, ok, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
};

const visitor = { cookies: new Map() };
async function call(person, path, { method = "GET", body, headers = {} } = {}) {
  const json = body && !(body instanceof FormData);
  const response = await fetch(BASE + path, {
    method,
    redirect: "manual",
    headers: { cookie: [...person.cookies].map(([key, value]) => `${key}=${value}`).join("; "), ...(json ? { "content-type": "application/json" } : {}), ...headers },
    body: json ? JSON.stringify(body) : body,
  });
  for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const at = pair.indexOf("=");
    if (!pair.slice(at + 1) || /max-age=0/i.test(cookie)) person.cookies.delete(pair.slice(0, at));
    else person.cookies.set(pair.slice(0, at), pair.slice(at + 1));
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  let data = null;
  try {
    data = JSON.parse(bytes.toString());
  } catch {
    // Not every answer is JSON.
  }
  return { status: response.status, headers: response.headers, bytes, data };
}

const people = {};
const orgs = [];
try {
  /* ─── Health and headers ─────────────────────────────────────────────────── */
  // Just started, the first connection to a distant database may take longer than the check waits.
  let health = await call(visitor, "/api/health");
  for (let n = 0; n < 5 && health.status === 503; n += 1) {
    console.log("NOTE  the database wasn't reachable yet (503)");
    await new Promise((resolve) => setTimeout(resolve, 2000));
    health = await call(visitor, "/api/health");
  }
  check("health check reaches the database and says nothing else", health.status === 200 && health.bytes.toString() === '{"ok":true}');
  const page = await call(visitor, "/sign-in");
  const header = (name, from = page) => from.headers.get(name) ?? "";
  check("pages can't be framed by other sites", header("content-security-policy").includes("frame-ancestors 'self'"));
  check("nosniff, referrer, permissions and transport headers", header("x-content-type-options") === "nosniff" && header("referrer-policy") === "strict-origin-when-cross-origin" && header("permissions-policy").includes("camera=(self)") && header("strict-transport-security").includes("max-age"));
  check("the server doesn't name its software", !header("x-powered-by"));
  const booking = await call(visitor, "/book/nobody-by-this-name");
  check("booking pages may still be embedded", !header("content-security-policy", booking).includes("frame-ancestors"));
  for (const path of ["/home", "/inbox", "/meetings", "/settings/security"]) {
    const { status, headers } = await call(visitor, path);
    check(`${path} sends a visitor to sign in`, status === 307 && (headers.get("location") ?? "").includes("/sign-in"), String(status));
  }

  /* ─── Every route, without a sign-in ─────────────────────────────────────── */
  // Answer visitors by design: signing in, public booking pages, and the health check.
  const open = /^\/api\/(health$|auth\/|book\/|rsvp\/|meetings\/join$)/;
  const root = new URL("../../src/app/api/", import.meta.url);
  const routes = readdirSync(root, { recursive: true })
    .map((file) => String(file).replaceAll("\\", "/"))
    .filter((file) => file.endsWith("route.ts"))
    .flatMap((file) => {
      const source = readFileSync(new URL(file, root), "utf8");
      const path = `/api/${file.replace(/\/route\.ts$/, "").replace(/\[[^\]]+\]/g, "none-by-this-id")}`;
      return [...source.matchAll(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)].map(([, method]) => ({ path, method }));
    })
    .filter(({ path }) => !open.test(path));
  const answered = [];
  for (let at = 0; at < routes.length; at += 8)
    await Promise.all(routes.slice(at, at + 8).map(async ({ path, method }) => {
      const { status, headers, bytes } = await call({ cookies: new Map() }, path, { method, ...(method === "GET" ? {} : { body: {} }) });
      const refused = status >= 400 && status < 500 || status === 503 || (status >= 300 && status < 400 && (headers.get("location") ?? "").includes("/sign-in"));
      // Google and Microsoft expect a plain acknowledgement whatever they send; it must stay empty.
      const acknowledged = path.includes("/webhooks/") && status < 300 && bytes.length === 0;
      // Google, Microsoft and Zoom send browsers back here: without the sign-in it began with, it goes to our own page and says so.
      const target = new URL(headers.get("location") ?? "/", BASE);
      const sentBack = path.endsWith("/callback") && status === 307 && target.origin === new URL(BASE).origin && /[?&](connect|connection|zoom)=(expired|failed)\b/.test(target.search);
      if (!refused && !acknowledged && !sentBack) answered.push(`${method} ${path} ${status}`);
    }));
  check(`all ${routes.length} private API operations refuse a visitor`, routes.length > 150 && !answered.length, answered.join(", "));

  /* ─── Accounts ───────────────────────────────────────────────────────────── */
  await Promise.all(["a", "b", "c"].map(async (name) => {
    const [email, password] = [`mo-inf-${tag}-${name}@meetingos-test.invalid`, `In7${randomBytes(9).toString("hex")}`];
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: `Test ${name}` } });
    if (error) throw error;
    people[name] = { id: data.user.id, email, cookies: new Map() };
    const signedIn = await call(people[name], "/api/auth/sign-in", { method: "POST", body: { email, password } });
    if (signedIn.status !== 200) throw new Error(`sign-in ${name}: ${signedIn.status}`);
  }));
  const { a, b, c } = people;
  for (const [person, name] of [[a, `Infra A ${tag}`], [c, `Infra B ${tag}`]]) {
    const { data } = await call(person, "/api/orgs", { method: "POST", body: { name } });
    orgs.push({ person, id: data?.data?.id, name });
  }
  const invited = await call(a, `/api/orgs/${orgs[0].id}/invitations`, { method: "POST", body: { email: b.email, role: "member" } });
  const joined = await call(b, "/api/invitations/accept", { method: "POST", body: { token: (invited.data?.data?.inviteUrl ?? "").split("/invite/")[1] } });
  check("A and B share an organization, C has another", joined.status === 200 && Boolean(orgs[0].id && orgs[1].id), String(joined.status));

  /* ─── Meeting files ──────────────────────────────────────────────────────── */
  const meeting = await call(a, "/api/meetings", { method: "POST", body: { title: `Infra ${tag}`, startUtc: new Date(Date.now() + 86_400_000).toISOString(), durationMinutes: 30, timeZone: "UTC" } });
  const id = meeting.data?.id ?? meeting.data?.meeting?.id ?? meeting.data?.data?.id;
  check("A schedules a meeting", Boolean(id), `${meeting.status} ${id ? "" : meeting.bytes.toString().slice(0, 120)}`);
  const text = Buffer.from(`Private plan ${tag}\n`.repeat(4000));
  const upload = (person, name, bytes) => {
    const form = new FormData();
    form.append("file", new Blob([bytes]), name);
    return call(person, `/api/meetings/${id}/workspace/documents/upload`, { method: "POST", body: form });
  };
  const uploaded = await upload(a, "plan.txt", text);
  const doc = uploaded.data?.result?.document?.id ?? uploaded.data?.document?.id;
  check("A attaches a file", uploaded.status === 200 && Boolean(doc), `${uploaded.status} ${doc ? "" : uploaded.bytes.toString().slice(0, 200)}`);
  const file = `/api/meetings/${id}/workspace/documents/${doc}/file`;
  const whole = await call(a, file);
  check("and gets the same bytes back", whole.status === 200 && whole.bytes.equals(text));
  check("served private, sandboxed and unsniffed", whole.headers.get("cache-control") === "private, no-store" && (whole.headers.get("content-security-policy") ?? "").includes("default-src 'none'") && whole.headers.get("x-content-type-options") === "nosniff");
  const part = await call(a, file, { headers: { range: "bytes=8-11" } });
  check("byte ranges work", part.status === 206 && part.bytes.toString() === "plan", String(part.status));
  for (const [who, person] of [["a colleague who isn't invited", b], ["another organization", c], ["a visitor", visitor]]) {
    const { status, bytes } = await call(person, file);
    check(`refused: ${who}`, [401, 403, 404].includes(status) && !bytes.includes("Private plan"), String(status));
  }
  check("refused: C uploads into A's meeting", [401, 403, 404].includes((await upload(c, "x.txt", Buffer.from("x"))).status));
  const page2 = await upload(a, "page.html", Buffer.from("<script>alert(1)</script>"));
  check("refused: a web page as document", page2.status === 415, String(page2.status));
  const renamed = await upload(a, "program.pdf", Buffer.from("MZ not a pdf"));
  check("refused: a file that isn't what its name says", renamed.status === 415, String(renamed.status));
  const removed = await call(a, `/api/meetings/${id}/workspace/ops`, { method: "POST", body: { type: "document.remove", docId: doc } });
  check("A removes the file and it is gone", removed.status === 200 && (await call(a, file)).status === 404, String(removed.status));

  /* ─── Timings ────────────────────────────────────────────────────────────── */
  if (process.argv.includes("--timings")) {
    for (const path of ["/api/health", "/home", "/inbox", "/calendar", "/meetings", "/people", "/communicate", "/api/home", "/api/notifications", `/api/meetings/${id}/workspace`]) {
      const times = [];
      let status = 0;
      for (let n = 0; n < 6; n += 1) {
        const start = performance.now();
        ({ status } = await call(a, path));
        times.push(performance.now() - start);
      }
      const warm = times.slice(1).sort((x, y) => x - y);
      console.log(`TIME  ${path.replace(id, "<id>")}  first ${Math.round(times[0])} ms, then median ${Math.round(warm[2])} ms, slowest ${Math.round(warm[4])} ms  [${status}]`);
    }
  }

  /* ─── Rate limits ────────────────────────────────────────────────────────── */
  const victim = `mo-inf-${tag}-nobody@meetingos-test.invalid`;
  const guess = (forwarded) => call({ cookies: new Map() }, "/api/auth/forgot-password", { method: "POST", body: { email: victim }, headers: { "x-forwarded-for": forwarded } });
  const one = [];
  // The made-up first entry changes every time; the address our proxy would add doesn't.
  for (let n = 0; n < 7; n += 1) one.push((await guess(`10.9.${n}.1, 203.0.113.${parseInt(tag.slice(0, 2), 16)}`)).status);
  check("a made-up address doesn't get around the limit", one.slice(5).every((status) => status === 429), one.join(" "));
  check("requests for one account from other addresses count together", (await guess(`198.51.100.${parseInt(tag.slice(2, 4), 16)}`)).status === 429);
} catch (error) {
  failures += 1;
  console.log(`FAIL  stopped: ${error.message}`);
} finally {
  for (const { person, id, name } of orgs) if (id) await call(person, `/api/orgs/${id}`, { method: "DELETE", body: { confirmName: name } }).catch(() => undefined);
  const gone = await Promise.all(Object.values(people).map((person) => admin.auth.admin.deleteUser(person.id)));
  check("test accounts removed", gone.every(({ error }) => !error));
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
