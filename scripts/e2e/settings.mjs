/**
 * Settings, end to end, against a running server and the real sign-in service.
 *
 *   node scripts/e2e/settings.mjs http://localhost:3015 [keep.json]
 *
 * Throwaway accounts use the endpoints the screens use, and are deleted at the
 * end unless a file is named (then --delete <file> removes them later). Run it
 * only against an isolated preview schema.
 */
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
if (process.argv[2] === "--delete") {
  for (const user of JSON.parse(readFileSync(process.argv[3], "utf8"))) await admin.auth.admin.deleteUser(user.id);
  rmSync(process.argv[3]);
  console.log("accounts deleted");
  process.exit(0);
}
const BASE = process.argv[2] ?? "http://localhost:3015";
if (!/^http:\/\/localhost:/.test(BASE)) throw new Error("Only a server on this computer.");
const keep = process.argv[3];
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${typeof detail === "string" ? detail.slice(0, 300) : JSON.stringify(detail).slice(0, 300)})`}`);
  if (!ok) failures++;
};
const tag = randomBytes(3).toString("hex");
const made = [];
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:140.0) Gecko/20100101 Firefox/140.0";

class Browser {
  constructor(agent = CHROME) {
    this.cookies = new Map();
    this.agent = agent;
  }
  async ask(path, method = "GET", body, type = "application/json") {
    const response = await fetch(BASE + path, { method, redirect: "manual", headers: { "user-agent": this.agent, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), origin: BASE, ...(body ? { "content-type": type } : {}) }, body: body ? (type === "application/json" ? JSON.stringify(body) : body) : undefined });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const at = pair.indexOf("=");
      if (!pair.slice(at + 1) || attrs.some((a) => /max-age=0/i.test(a))) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const text = await response.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    return { status: response.status, json, text, location: response.headers.get("location"), type: response.headers.get("content-type") };
  }
  signIn(person) { return this.ask("/api/auth/sign-in", "POST", { email: person.email, password: person.password }); }
}
class Person extends Browser {
  constructor(name, key) {
    super();
    this.name = name;
    this.email = `mo-settings-${key}-${tag}@meetingos-test.invalid`;
    this.password = "Aa1" + randomBytes(9).toString("hex");
  }
  async join() {
    const { data, error } = await admin.auth.admin.createUser({ email: this.email, password: this.password, email_confirm: true, user_metadata: { name: this.name } });
    if (error) throw error;
    this.id = data.user.id;
    made.push(this);
    const result = await this.signIn(this);
    if (result.status !== 200) throw new Error(`sign-in ${result.status} ${result.text.slice(0, 200)}`);
    return this;
  }
}
/** The code an authenticator app shows for a key. */
function totp(secret, at = Date.now()) {
  const bits = [...secret.replace(/=+$/, "").toUpperCase()].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

try {
  const [ada, ben, cleo] = await Promise.all([new Person("Ada Okafor", "ada").join(), new Person("Ben Lindqvist", "ben").join(), new Person("Cleo Marchetti", "cleo").join()]);
  const patch = (who, change) => who.ask("/api/settings/preferences", "PATCH", change);
  let r;

  // Signed out and foreign access.
  const nobody = new Browser();
  const closed = await Promise.all([patch(nobody, { theme: "dark" }), nobody.ask("/api/account/sessions"), nobody.ask("/api/account/export"), nobody.ask("/api/account", "DELETE", { password: "x", confirm: "x" }), nobody.ask("/api/settings/schedule", "PATCH", { shareFreeBusy: false })]);
  check("signed out, every settings endpoint refuses", closed.every((a) => a.status === 401), closed.map((a) => a.status).join());
  r = await nobody.ask("/settings/security");
  check("signed out, the pages lead to signing in", r.status >= 300 && r.status < 400 && /sign-in/.test(r.location ?? ""), `${r.status} ${r.location}`);

  // A profile, preferences: save, reload, sign out and in, another device, another person.
  check("a profile is read and saved", (await ada.ask("/api/people/me", "PATCH", { headline: "Runs the numbers" })).status === 200 && (await ada.ask("/settings/profile")).text.includes("Runs the numbers"));
  r = await patch(ada, { theme: "dark", textSize: "large", startPage: "calendar", meeting: { mic: false } });
  check("preferences are saved", r.status === 200 && r.json.preferences?.theme === "dark", r.text);
  check("wrong values and foreign fields are refused", (await patch(ada, { theme: "neon" })).status === 400 && (await patch(ada, { userId: ben.id, theme: "light" })).status === 400);
  check("they are there after loading again", /"startPage\\?":\\?"calendar/.test((await ada.ask("/settings/appearance")).text));
  check("another person has their own", /"startPage\\?":\\?"home/.test((await ben.ask("/settings/appearance")).text));
  await ada.ask("/api/auth/sign-out", "POST");
  check("signing out ends the session", (await ada.ask("/api/account/sessions")).status === 401);
  r = await ada.signIn(ada);
  check("signing in again opens the chosen start page", r.status === 200 && /calendar/.test(JSON.stringify(r.json)), r.text);
  check("and everything is still there", /"textSize\\?":\\?"large/.test((await ada.ask("/settings/accessibility")).text));
  check("time zone and quiet hours are saved", (await ada.ask("/api/settings/schedule", "PATCH", { timeZone: "Africa/Lagos", quietHoursEnabled: true, quietStartMinute: 1320, quietEndMinute: 420 })).status === 200 && (await ada.ask("/settings/region")).text.includes("Africa/Lagos"));

  // An organization: Ada owns it, Ben is a member, Cleo is not in it.
  const org = (await ada.ask("/api/orgs", "POST", { name: `Northwind ${tag}` })).json.data?.id;
  const link = (await ada.ask(`/api/orgs/${org}/invitations`, "POST", { email: ben.email, role: "member" })).json.data?.inviteUrl ?? "";
  check("a member is invited and joins", (await ben.ask("/api/invitations/accept", "POST", { token: link.split("/invite/")[1] })).status === 200, link);
  await ben.ask("/api/orgs/active", "POST", { organizationId: org });
  await ada.ask("/api/orgs/active", "POST", { organizationId: org });
  const policy = `/api/orgs/${org}/policy`;
  const tries = await Promise.all([ben.ask(policy, "PATCH", { aiEnabled: false }), ben.ask(`/api/orgs/${org}/profile`, "PATCH", { description: "x" }), ben.ask(`/api/orgs/${org}/suspended`, "POST", { userId: ada.id, action: "suspend" }), ben.ask(`/api/orgs/${org}/suspended`), ben.ask(`/api/orgs/${org}/members/${ada.id}`, "DELETE")]);
  check("a member can't change the organization directly", tries.every((a) => a.status === 403), tries.map((a) => a.status).join());
  const outside = await Promise.all([cleo.ask(policy), cleo.ask(policy, "PATCH", { aiEnabled: false }), cleo.ask(`/api/orgs/${org}/profile`), cleo.ask(`/api/orgs/${org}/logo`), cleo.ask(`/api/orgs/${org}/suspended`)]);
  check("somebody outside sees and changes nothing", outside.every((a) => a.status === 404 || a.status === 403), outside.map((a) => a.status).join());
  for (const page of ["policies", "activity"]) check(`a member can't open /settings/${page}`, ((a) => a.status >= 300 || a.text.includes("NEXT_REDIRECT"))(await ben.ask(`/settings/${page}`)));

  check("the owner saves details", (await ada.ask(`/api/orgs/${org}/profile`, "PATCH", { description: "We ship things", website: "example.com", country: "NG" })).status === 200 && (await ben.ask("/settings/organization")).text.includes("We ship things"));
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  r = await ada.ask(`/api/orgs/${org}/logo`, "PUT", png, "image/png");
  check("a logo is stored", r.status === 200 && Boolean(r.json.data?.logo), r.text);
  check("members get it, others don't", (await ben.ask(`/api/orgs/${org}/logo`)).type === "image/png" && (await cleo.ask(`/api/orgs/${org}/logo`)).status === 404);
  check("something else than a picture is refused", (await ada.ask(`/api/orgs/${org}/logo`, "PUT", Buffer.from("<svg onload=alert(1)>"), "image/png")).status === 400);
  check("a member can't replace the logo", (await ben.ask(`/api/orgs/${org}/logo`, "PUT", png, "image/png")).status === 403);
  check("the logo is removed", (await ada.ask(`/api/orgs/${org}/logo`, "DELETE")).status === 200 && (await ada.ask(`/api/orgs/${org}/logo`)).status === 404);

  // Rules, enforced where they matter.
  await ada.ask(policy, "PATCH", { aiEnabled: false, allowRecording: false, allowTranscription: false, requireWaitingRoom: true, guestsInMeetings: false, inviteDomains: ["example.com"] });
  check("AI off is seen by the member", (await ben.ask("/settings/intelligence")).text.includes("has switched AI off"));
  check("an address of another domain can't be invited", (await ada.ask(`/api/orgs/${org}/invitations`, "POST", { email: "x@example.org", role: "member" })).status === 403);
  const meeting = (await ben.ask("/api/meetings", "POST", { title: "Rules check", kind: "one-on-one" })).json.meeting?.id;
  r = await ben.ask(`/api/meetings/${meeting}/host`);
  check("the host learns the rules", r.json.organization?.recording === false && r.json.organization?.waitingRoom === true, r.text);
  r = await ben.ask(`/api/meetings/${meeting}/recordings`, "POST", { action: "start" });
  check("recording is refused by the server", r.status === 403, `${r.status} ${r.text}`);
  const guest = await new Browser().ask("/api/meetings/join", "POST", { meetingId: meeting, displayName: "Guest" });
  check("a guest doesn't get in", guest.status >= 400, `${guest.status} ${guest.text}`);
  check("the activity shows who changed the rules", /changed the rules/.test((await ada.ask("/settings/activity")).text));

  // Suspending and coming back.
  check("a member is suspended", (await ada.ask(`/api/orgs/${org}/suspended`, "POST", { userId: ben.id, action: "suspend" })).status === 200);
  check("and is out at once", (await ben.ask(policy)).status === 404 && !(await ben.ask("/settings/organization")).text.includes("We ship things"));
  check("and comes back", (await ada.ask(`/api/orgs/${org}/suspended`, "POST", { userId: ben.id, action: "reactivate" })).status === 200 && (await ben.ask(policy)).status === 200);

  // Every page, and every anchor the search leads to.
  const { SETTINGS } = await import("node:module").then(() => import("../../src/lib/settings/catalog.ts"));
  const missing = [];
  for (const page of SETTINGS.flatMap((group) => group.pages)) {
    const answer = await ada.ask(`/settings/${page.id}`);
    if (answer.status !== 200 || answer.text.includes("This page couldn")) missing.push(`${page.id} ${answer.status}`);
    // The camera page is drawn in the browser only.
    else if (page.id !== "devices") missing.push(...page.settings.filter((item) => !answer.text.includes(`id="${item.id}"`)).map((item) => `${page.id}#${item.id}`));
  }
  check("every page opens, with every setting the search knows", missing.length === 0, missing.join(", "));
  const secrets = await Promise.all(["integrations", "inbox", "help"].map((page) => ada.ask(`/settings/${page}`)));
  check("no key or token is in the pages", secrets.every((a) => ![env.SUPABASE_SECRET_KEY, env.LIVEKIT_API_SECRET, env.APP_ENCRYPTION_KEY].filter(Boolean).some((key) => a.text.includes(key)) && !/accessTokenCipher|refreshTokenCipher/.test(a.text)));

  // Sessions.
  const other = new Browser(FIREFOX);
  await other.signIn(ada);
  r = await ada.ask("/api/account/sessions");
  check("another device is listed", r.json.sessions?.length === 2 && r.json.sessions[0].current && /Firefox/.test(r.json.sessions[1].device), r.json.sessions);
  check("a session of somebody else can't be ended", (await cleo.ask("/api/account/sessions", "DELETE", { id: r.json.sessions?.[1]?.id })).status === 404 && (await other.ask("/api/account/sessions")).status === 200);
  check("ending it works at once", (await ada.ask("/api/account/sessions", "DELETE", { id: r.json.sessions?.[1]?.id })).status === 200 && (await other.ask("/api/account/sessions")).status === 401);

  // Password.
  const next = "Bb2" + randomBytes(9).toString("hex");
  check("a wrong current password is refused", (await ada.ask("/api/account/password", "POST", { current: "wrong-one-1", next })).status >= 400);
  await other.signIn(ada);
  r = await ada.ask("/api/account/password", "POST", { current: ada.password, next });
  check("the password is changed", r.status === 200, r.text);
  check("this device stays, others are signed out", (await ada.ask("/api/account/sessions")).status === 200 && (await other.ask("/api/account/sessions")).status === 401);
  check("the old password no longer works", (await new Browser().signIn(ada)).status === 401);
  ada.password = next;
  check("the new one does", (await new Browser(FIREFOX).signIn(ada)).status === 200);

  // Two-step verification.
  r = await cleo.ask("/api/account/two-step", "POST", { step: "start", password: cleo.password });
  const { factorId, secret } = r.json;
  check("two-step verification starts with the password", r.status === 200 && Boolean(secret), r.status);
  if (secret) {
    check("a wrong code doesn't switch it on", (await cleo.ask("/api/account/two-step", "POST", { step: "finish", factorId, code: totp(secret) === "000000" ? "111111" : "000000" })).status >= 400);
    check("the right one does", (await cleo.ask("/api/account/two-step", "POST", { step: "finish", factorId, code: totp(secret) })).status === 200);
    const half = new Browser(FIREFOX);
    r = await half.signIn(cleo);
    // A page answers while it streams, so its status says little: what counts is what is in it.
    const seen = await Promise.all(["/home", "/settings/security", "/people"].map((path) => half.ask(path)));
    const shut = await Promise.all(["/api/account/sessions", "/api/account/export", "/api/people/me", "/api/orgs"].map((path) => half.ask(path)));
    check("the password alone isn't enough any more", r.status === 403 && shut.every((a) => a.status === 401) && seen.every((a) => /sign-in/.test(a.location ?? a.text) && !a.text.includes(cleo.email) && !a.text.includes(cleo.name)), r.text);
    // A code counts once, so wait for the next one.
    await new Promise((resolve) => setTimeout(resolve, 30_500 - (Date.now() % 30_000)));
    check("with the code it is", (await half.ask("/api/auth/mfa", "POST", { code: totp(secret) })).status === 200 && (await half.ask("/api/account/sessions")).status === 200);
    check("it can be switched off with the password", (await cleo.ask("/api/account/two-step", "POST", { step: "stop", password: cleo.password })).status === 200);
  }
  check("the history shows it", /two-step/i.test((await cleo.ask("/settings/security")).text) && ((await cleo.ask("/api/account/sessions")).json.history ?? []).length >= 3);

  // Data.
  r = await ada.ask("/api/account/export");
  check("the download holds the own data, not secrets or others", r.status === 200 && r.text.includes(ada.email) && r.text.includes("Runs the numbers") && !/cipher|tokenHash|passwordHash/i.test(r.text) && !r.text.includes(cleo.email), r.status);
  check("the only owner can't leave others without one", (await ada.ask("/api/account", "DELETE", { password: ada.password, confirm: ada.email })).status === 409);
  check("deleting needs the right password", (await cleo.ask("/api/account", "DELETE", { password: "wrong-one-1", confirm: cleo.email })).status >= 400 && (await cleo.ask("/api/account/sessions")).status === 200);
  r = await cleo.ask("/api/account", "DELETE", { password: cleo.password, confirm: cleo.email });
  check("an account is deleted", r.status === 200 && Boolean((await admin.auth.admin.getUserById(cleo.id)).error) && (await new Browser().signIn(cleo)).status === 401, r.text);
} catch (error) {
  check("the run finished", false, String(error?.stack ?? error));
} finally {
  if (keep) writeFileSync(keep, JSON.stringify(made.filter((user) => user.name !== "Cleo Marchetti").map(({ id, name, email, password }) => ({ id, name, email, password }))));
  else await Promise.all(made.map((user) => admin.auth.admin.deleteUser(user.id)));
  console.log(failures ? `${failures} failed` : "all passed");
  process.exit(failures ? 1 : 0);
}
