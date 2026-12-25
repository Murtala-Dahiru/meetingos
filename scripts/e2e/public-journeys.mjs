/**
 * The way into MeetingOS, end to end, against a running server: sign-up,
 * setup, sign-in, password reset, invitations, booking, guests, route access.
 *
 *   node scripts/e2e/public-journeys.mjs http://localhost:3012 preview_public
 *
 * Run it only against an isolated preview schema. The links Supabase would
 * send by email are made with the admin key instead, so no email leaves: this
 * proves the links work, not that the emails arrive. Accounts are throwaway
 * and deleted at the end.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const BASE = process.argv[2] ?? "http://localhost:3012";
if (!/^http:\/\/localhost:30(?!00)\d\d$/.test(BASE)) throw new Error("Only a local preview server, never port 3000 (live data).");

const schema = process.argv[3] ?? "preview_public";
if (!/^preview_[a-z0-9_]+$/.test(schema)) throw new Error("Name the preview_* schema of that server.");
const direct = new URL(env.DIRECT_URL);
direct.searchParams.set("schema", schema);
direct.searchParams.set("connection_limit", "1");
const db = new PrismaClient({ datasources: { db: { url: direct.toString() } } });

const tag = randomBytes(3).toString("hex");
const users = [];
let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === undefined ? "" : `  (${JSON.stringify(detail).slice(0, 300)})`}`);
  if (!ok) failures++;
};

let address = 1;
/** One browser: its cookies and its own address, so the limits per address don't mix. */
class Browser {
  cookies = new Map();
  lines = [];
  ip = `10.9.${Math.floor(Math.random() * 250)}.${address++}`;
  async ask(path, method = "GET", body) {
    const response = await fetch(path.startsWith("http") ? path : BASE + path, { method, redirect: "manual", signal: AbortSignal.timeout(60_000), headers: { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), origin: BASE, "x-forwarded-for": this.ip, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    this.lines = response.headers.getSetCookie();
    for (const line of this.lines) {
      const [pair, ...attributes] = line.split(";");
      const at = pair.indexOf("=");
      const gone = !pair.slice(at + 1) || attributes.some((a) => /max-age=0\b/i.test(a) || /expires=Thu, 01 Jan 1970/i.test(a));
      if (gone) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const text = await response.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    const location = response.headers.get("location");
    return { status: response.status, text, json, to: location ? location.replace(BASE, "") : null };
  }
  post(path, body) { return this.ask(path, "POST", body); }
  /** A page, or where it sends the visitor. Streamed redirects count too. */
  async page(path) {
    const answer = await this.ask(path);
    return { ...answer, to: answer.to ?? /NEXT_REDIRECT;[a-z]+;([^;]+);/.exec(answer.text)?.[1] ?? null };
  }
}
const person = (key) => ({ email: `mo-public-${key}-${tag}@meetingos-test.invalid`, password: `Aa1${randomBytes(9).toString("hex")}` });
async function emailedLink(type, who, next, name) {
  const { data, error } = await admin.auth.admin.generateLink({ type, email: who.email, ...(type === "signup" ? { password: who.password, options: { data: { name, onboarding: { status: "pending", step: "profile" } } } } : {}) });
  if (error) throw error;
  if (type === "signup") users.push(data.user.id);
  return `/auth/callback?token_hash=${data.properties.hashed_token}&type=${type}&next=${encodeURIComponent(next)}`;
}
const setup = (browser, body) => browser.post("/api/onboarding", body);

/** A, B and the password: one new person. Returns them signed in, as owner of an organization. */
async function newPerson() {
  const who = person("ada"), me = new Browser();
  const early = await me.post("/api/auth/sign-in", { ...who, remember: true });
  check("A  no account yet: sign-in is refused", early.status === 401, early.json);
  const link = await emailedLink("signup", who, "/onboarding", "Ada Okafor");
  const unconfirmed = await me.post("/api/auth/sign-in", { ...who, remember: true });
  check("A  before confirming: sign-in says so", unconfirmed.status === 403 && unconfirmed.json.code === "email-not-confirmed", unconfirmed.json);
  const opened = await me.ask(link);
  check("A  the confirmation link signs in and leads to the setup", opened.to === "/onboarding", opened.to);
  const again = await new Browser().ask(link);
  check("A  a used link is explained", again.to?.startsWith("/sign-in?link=expired"), again.to);
  const first = await me.page("/onboarding");
  check("A  the setup opens on the first step", first.status === 200 && first.text.includes("How should people see you?"), first.to);
  const saved = await setup(me, { step: "profile", name: "Ada Okafor", title: "Founder", handle: `ada.${tag}`, timeZone: "Africa/Lagos" });
  check("A  profile is saved", saved.status === 200, saved.json);
  const resumed = await me.page("/onboarding");
  check("A  after a reload the setup goes on at step two", resumed.text.includes("Where do you work?"), resumed.to);
  const around = await Promise.all(["/home", "/calendar", "/settings/profile", "/meetings"].map((path) => me.page(path)));
  check("A  no address leads around an unfinished setup", around.every((answer) => answer.to === "/onboarding"), around.map((answer) => answer.to));
  check("A  finish later is accepted", (await setup(me, { step: "later" })).status === 200);
  const home = await me.page("/home");
  check("A  Home opens and reminds of the setup", home.status === 200 && /Finish it in a minute/.test(home.text), { status: home.status, to: home.to });
  const made = await setup(me, { step: "workspace", choice: "create", name: `Okafor Studio ${tag}` });
  await setup(me, { step: "workspace", choice: "create", name: `Okafor Studio ${tag}` });
  const orgs = (await me.ask("/api/orgs")).json.data;
  check("A  asked twice, one organization is made, and it is active", made.status === 200 && orgs?.memberships.filter((m) => !m.personal).length === 1 && orgs.active.name === `Okafor Studio ${tag}`, orgs);
  await setup(me, { step: "preferences", hours: { days: [0, 1, 2, 3, 4, 5, 6], start: 0, end: 1440 }, followUpReminders: true });
  const done = await me.page("/onboarding");
  check("A  a finished setup leads to Home", done.to === "/home", done.to);
  const mine = (await me.ask("/api/people/me")).json.data;
  check("A  the profile in Settings has what was entered", mine?.name === "Ada Okafor" && mine.title === "Founder" && mine.handle === `ada.${tag}`, mine);
  return { who, me, org: orgs.active };
}

async function returning({ who, me }) {
  const wrong = await new Browser().post("/api/auth/sign-in", { email: who.email, password: "wrong-pass-1", remember: true });
  const reopened = await Promise.all(["/home", "/calendar", "/settings/profile"].map((path) => me.page(path)));
  check("B  a finished setup never comes back", reopened.every((answer) => answer.status === 200 && !answer.to), reopened.map((answer) => [answer.status, answer.to]));
  check("B  a wrong password is refused", wrong.status === 401 && wrong.json.code === "invalid-credentials", wrong.json);
  const kept = new Browser(), brief = new Browser();
  const signedIn = await kept.post("/api/auth/sign-in", { ...who, remember: true });
  check("B  the right one signs in, without the setup", signedIn.status === 200 && signedIn.json.data?.setup === false, signedIn.json);
  check("B  'keep me signed in' sets an end date", kept.lines.some((l) => /auth-token/.test(l) && /max-age=[1-9]/i.test(l)));
  await brief.post("/api/auth/sign-in", { ...who, remember: false });
  const session = brief.lines.filter((l) => /auth-token/.test(l) && !/max-age=0/i.test(l));
  check("B  without it the session ends with the browser", session.length > 0 && session.every((l) => !/max-age|expires/i.test(l)) && session.every((l) => /httponly/i.test(l)));
  const back = await kept.page("/sign-in");
  check("B  somebody signed in is sent on from the sign-in page", back.to === "/home", back.to);
  await brief.post("/api/auth/sign-out");
  const out = await brief.page("/home");
  check("B  after signing out Home asks to sign in", out.to?.startsWith("/sign-in?next=%2Fhome"), out.to);

  const ordinary = await kept.post("/api/auth/reset-password", { password: "Another1pass" });
  check("P  an ordinary session can't set a new password through the reset", ordinary.status === 401, ordinary.json);
  const reset = new Browser();
  const link = await emailedLink("recovery", who, "/reset-password");
  check("P  the reset link opens the form", (await reset.ask(link)).to === "/reset-password" && (await reset.page("/reset-password")).text.includes("Confirm new password"));
  check("P  a weak password is refused", (await reset.post("/api/auth/reset-password", { password: "short" })).status === 400);
  const fresh = `Bb2${randomBytes(9).toString("hex")}`;
  const changed = await reset.post("/api/auth/reset-password", { password: fresh });
  check("P  a new password is accepted", changed.status === 200, changed.json);
  check("P  the link works once", (await new Browser().ask(link)).to === "/forgot-password?expired=1");
  const [old, now] = await Promise.all([new Browser().post("/api/auth/sign-in", { ...who, remember: true }), new Browser().post("/api/auth/sign-in", { email: who.email, password: fresh, remember: true })]);
  check("P  the old password is dead, the new one works", old.status === 401 && now.status === 200, [old.status, now.status]);
  check("P  other sessions are ended", (await kept.ask("/api/orgs")).status === 401 && (await me.ask("/api/orgs")).status === 401);
}

async function invited({ me, org }) {
  const who = person("ben"), ben = new Browser(), stranger = new Browser();
  const invitation = await me.post(`/api/orgs/${org.id ?? org.organizationId}/invitations`, { email: who.email, role: "member" });
  const path = invitation.json.data?.inviteUrl?.replace(/^https?:\/\/[^/]+/, "");
  const landing = await ben.page(path);
  check("C  the invitation opens without an account and keeps itself for sign-up", landing.status === 200 && landing.text.includes(`/sign-up?next=${encodeURIComponent(path)}`), landing.status);
  await stranger.ask(await emailedLink("signup", person("eve"), "/onboarding", "Eve Stranger"));
  const token = path.split("/").pop();
  const wrong = await stranger.post("/api/invitations/accept", { token });
  check("C  somebody else can't use it", wrong.status === 403, wrong.json);
  const confirmed = await ben.ask(await emailedLink("signup", who, path, "Ben Lindqvist"));
  check("C  confirming the address leads back to the invitation", confirmed.to === path, confirmed.to);
  check("C  it offers to join", (await ben.page(path)).text.includes(`Join ${org.name}`));
  check("C  accepting works once", (await ben.post("/api/invitations/accept", { token })).status === 200 && (await ben.post("/api/invitations/accept", { token })).status !== 200);
  const orgs = (await ben.ask("/api/orgs")).json.data;
  check("C  in the right organization, as a member", orgs?.active.name === org.name && orgs.active.role === "member", orgs?.active);
  check("C  then the setup goes on", (await ben.page("/onboarding?from=invitation")).text.includes("How should people see you?"));
  const id = org.id ?? org.organizationId;
  const [rename, outsider, log] = await Promise.all([ben.ask(`/api/orgs/${id}`, "PATCH", { name: "Taken over" }), stranger.ask(`/api/orgs/${id}/members`), ben.ask(`/api/orgs/${id}/audit`)]);
  check("R  a member can't administer, an outsider can't even see it", rename.status === 403 && outsider.status === 404 && log.status === 403, [rename.status, outsider.status, log.status]);
}

async function bookedAndGuest({ who, me }) {
  // The host's first booking link; the form that makes it belongs to Scheduling.
  const host = await db.user.findUniqueOrThrow({ where: { email: who.email } });
  await db.meetingType.create({ data: { userId: host.id, slug: "intro", name: "Intro call", durationMinutes: 30, isActive: true, videoProvider: "meetingos" } });
  await me.page("/calendar/scheduling");
  const profile = (await me.ask("/api/calendar/booking-profile")).json;
  const slug = profile.data?.slug ?? profile.slug ?? profile.data?.bookingSlug ?? /\/book\/([a-z0-9-]+)/.exec(JSON.stringify(profile))?.[1];
  const visitor = new Browser();
  const page = await visitor.page(`/book/${slug}`);
  check("E  the booking page opens without an account", page.status === 200 && !page.to && page.text.includes("Intro call"), { slug, status: page.status, to: page.to });
  const type = "intro";
  const slots = (await visitor.ask(`/api/book/${slug}/slots?type=${type}`)).json;
  const slot = (function find(value) {
    if (value && typeof value === "object") {
      if (typeof value.startUtc === "string" && typeof value.endUtc === "string") return value;
      for (const item of Object.values(value)) { const hit = find(item); if (hit) return hit; }
    }
    return null;
  })(slots);
  check("E  free times are offered", Boolean(slot), { type, slots });
  if (!slot) return;
  const guest = { name: "Gina Rossi", email: `gina-${tag}@meetingos-test.invalid` };
  const body = { meetingTypeSlug: type, slotStartUtc: slot.startUtc, slotEndUtc: slot.endUtc, guestName: guest.name, guestEmail: guest.email, guestTimeZone: "Europe/Rome", idempotencyKey: randomBytes(16).toString("hex") };
  const booked = await visitor.post(`/api/book/${slug}`, body);
  check("E  the time is booked", booked.status === 200 && booked.json.ok, booked.json);
  const taken = await new Browser().post(`/api/book/${slug}`, { ...body, guestEmail: `late-${tag}@meetingos-test.invalid`, idempotencyKey: randomBytes(16).toString("hex") });
  check("E  the same time can't be booked twice", taken.status !== 200, taken.status);
  const join = booked.json.joinUrl;
  check("E  a MeetingOS link comes with it", typeof join === "string" && join.startsWith(BASE), booked.json);
  if (!join) return;
  const room = await visitor.page(join.replace(BASE, ""));
  check("D  the meeting link opens for a guest, without signing in", room.status === 200 && !room.to?.startsWith("/sign-in"), { status: room.status, to: room.to });
  const link = join.split("/").pop();
  const joined = await visitor.post("/api/meetings/join", { ...(join.includes("/meet/") ? { link } : { meetingId: link }), displayName: guest.name });
  check("D  the guest is admitted or waits for the host", joined.json.ok === true || (joined.json.waiting === true && joined.json.code === "waiting-room"), joined.json);
  const priv = await visitor.page("/meetings");
  check("D  a guest gets nothing else", priv.to?.startsWith("/sign-in") && (await visitor.ask("/api/orgs")).status === 401, priv.to);
  const before = visitor.cookies.get("meetingos_guest");
  const own = await visitor.ask(await emailedLink("signup", { ...person("gina"), email: guest.email }, "/onboarding", guest.name));
  check("F  the guest signs up in the same browser and stays known to the meeting", own.to === "/onboarding" && visitor.cookies.get("meetingos_guest") === before && (await visitor.ask("/api/orgs")).status === 200, own.to);
}

async function routes() {
  const nobody = new Browser();
  const open = ["/", "/sign-in", "/sign-up", "/forgot-password", "/verify-email", "/privacy", "/terms", "/cookies", "/support", "/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/favicon.ico", "/apple-icon.png", "/opengraph-image.png"];
  const shut = ["/home", "/inbox", "/communicate", "/calendar", "/calendar/scheduling", "/meetings", "/memory", "/people", "/settings", "/settings/members", "/onboarding"];
  const apis = ["/api/home", "/api/shell", "/api/orgs", "/api/people", "/api/people/me", "/api/notifications", "/api/communicate/conversations", "/api/calendar/range"];
  const [a, b, c] = await Promise.all([open, shut, apis].map((list) => Promise.all(list.map(async (path) => [path, await nobody.page(path)]))));
  const bad = (list, ok) => list.filter(([, answer]) => !ok(answer)).map(([path, answer]) => [path, answer.status, answer.to]);
  check("R  public pages open for everyone", bad(a, (x) => x.status === 200 && !x.to).length === 0, bad(a, (x) => x.status === 200 && !x.to));
  check("R  private pages ask to sign in", bad(b, (x) => x.to?.startsWith("/sign-in?next=")).length === 0, bad(b, (x) => x.to?.startsWith("/sign-in?next=")));
  check("R  private endpoints answer 401", bad(c, (x) => x.status === 401).length === 0, bad(c, (x) => x.status === 401));
  const forged = await nobody.post("/api/onboarding", { step: "later" });
  check("R  the setup needs a session", forged.status === 401, forged.status);
  const html = Object.fromEntries(a.map(([path, answer]) => [path, answer.text]));
  check("S  the start page has title, description, canonical, sharing picture and one h1", /<title>[^<]+<\/title>/.test(html["/"]) && /name="description"/.test(html["/"]) && /rel="canonical"/.test(html["/"]) && /property="og:image"/.test(html["/"]) && (html["/"].match(/<h1/g) ?? []).length === 1);
  check("S  every picture has a text", !/<img(?![^>]*\balt=")[^>]*>/.test(html["/"]));
  check("S  the sitemap lists public pages only", /\/privacy/.test(html["/sitemap.xml"]) && !/\/home|\/settings|\/invite/.test(html["/sitemap.xml"]) && /Disallow: \/settings/.test(html["/robots.txt"]));
  const evil = await nobody.ask("/auth/callback?next=//evil.test&code=x");
  check("R  a forged return address stays on this site", evil.to?.startsWith("/sign-in"), evil.to);
}

try {
  const [ada] = await Promise.all([newPerson(), routes()]);
  await Promise.all([invited(ada), bookedAndGuest(ada)]);
  await returning(ada);
} catch (error) {
  check("the run finished", false, String(error?.stack ?? error));
} finally {
  await Promise.all(users.map((id) => admin.auth.admin.deleteUser(id)));
  await db.$disconnect();
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
