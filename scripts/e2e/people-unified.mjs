/**
 * People and relationships, end to end, against a running server.
 *
 *   node scripts/e2e/people-unified.mjs http://localhost:3007 [keep.json]
 *
 * Several real accounts and two separate organizations use the HTTP endpoints
 * the screens use. The accounts are throwaway (no emails are sent) and are
 * deleted at the end, unless a file is named: then their sign-ins are written
 * there for a look in the browser, and --delete <file> removes them later.
 * Run it only against an isolated preview schema.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
if (process.argv[2] === "--delete") {
  for (const user of JSON.parse(readFileSync(process.argv[3], "utf8"))) await admin.auth.admin.deleteUser(user.id);
  rmSync(process.argv[3]);
  console.log("accounts deleted");
  process.exit(0);
}
const BASE = process.argv[2] ?? "http://localhost:3007";
const keep = process.argv[3];

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)})`}`);
  if (!ok) failures++;
};
const tag = randomBytes(3).toString("hex");
const made = [];

class Person {
  constructor(name, key) {
    this.name = name;
    this.email = `mo-people-${key}-${tag}@meetingos-test.invalid`;
    this.password = "Aa1" + randomBytes(9).toString("hex");
    this.cookies = new Map();
  }
  async join() {
    const { data, error } = await admin.auth.admin.createUser({ email: this.email, password: this.password, email_confirm: true, user_metadata: { name: this.name } });
    if (error) throw error;
    this.id = data.user.id;
    made.push(this);
    const result = await this.post("/api/auth/sign-in", { email: this.email, password: this.password });
    if (result.status !== 200) throw new Error(`sign-in ${result.status}`);
    return this;
  }
  async ask(path, method = "GET", body) {
    const response = await fetch(BASE + path, { method, redirect: "manual", headers: { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "), origin: BASE, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const at = pair.indexOf("=");
      if (!pair.slice(at + 1) || attrs.some((a) => /max-age=0/i.test(a))) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const text = await response.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    return { status: response.status, json, text, location: response.headers.get("location") };
  }
  post(path, body) { return this.ask(path, "POST", body); }
  card(ref) { return this.ask(`/api/people/card?ref=${encodeURIComponent(ref)}&name=`); }
  async find(q) { return (await this.ask(`/api/people/search?q=${encodeURIComponent(q)}`)).json.people ?? []; }
}

try {
  const [ada, ben, cleo] = await Promise.all([new Person("Ada Okafor", "ada").join(), new Person("Ben Lindqvist", "ben").join(), new Person("Cleo Marchetti", "cleo").join()]);
  await Promise.all([ada, ben, cleo].map((p) => p.ask("/api/people/me")));
  const me = (await ben.ask("/api/people/me")).json;
  const benProfile = me.data ?? {};
  check("a new account has a username", /^[a-z0-9][a-z0-9._-]{2,}$/.test(benProfile.handle ?? ""), me);
  const handle = `ben.${tag}`;
  check("username and profile can be changed", (await ben.ask("/api/people/me", "PATCH", { handle, headline: "Builds bridges", title: "Engineer", phone: "+46 70 000", aboutAudience: "organization", phoneAudience: "connections" })).status === 200);
  check("a taken username is refused", (await cleo.ask("/api/people/me", "PATCH", { handle })).status === 409);

  // Two organizations: Ada and Ben in one, Cleo in her own.
  const org = (await ada.post("/api/orgs", { name: `Northwind ${tag}` })).json.data;
  const orgId = org?.id ?? org?.organizationId ?? org?.organization?.id;
  const other = (await cleo.post("/api/orgs", { name: `Southwind ${tag}` })).json.data;
  const otherId = other?.id ?? other?.organizationId ?? other?.organization?.id;
  const link = (await ada.post(`/api/orgs/${orgId}/invitations`, { email: ben.email, role: "member" })).json.data?.inviteUrl ?? "";
  check("an organization invitation is refused to somebody else", (await cleo.post("/api/invitations/accept", { token: link.split("/invite/")[1] })).status >= 400);
  check("an organization invitation is accepted", (await ben.post("/api/invitations/accept", { token: link.split("/invite/")[1] })).status === 200, link);

  // 1, 7, 8: another person's profile, by username and address.
  let r = await ada.card(`u_${ben.id}`);
  check("1  a colleague's profile opens", r.status === 200 && r.json.data.name === ben.name && r.json.data.headline === "Builds bridges" && r.json.data.sharedOrgs.some((o) => o.id === orgId), r.json);
  check("   the phone number stays with connections", r.json.data?.phone === null, r.json.data?.phone);
  check("   the page opens too", (await ada.ask(`/people/@${handle}`)).status === 200);
  check("7  search by username", (await ada.find(`@${handle}`)).some((hit) => hit.userId === ben.id));
  check("8  search by verified address", (await ada.find(ben.email)).some((hit) => hit.userId === ben.id));

  // 20 to 22: strangers.
  const [strange, missing] = [await cleo.card(`u_${ben.id}`), await cleo.card("u_00000000-0000-4000-8000-000000000000")];
  check("20 a stranger's profile is not available, and looks like one that doesn't exist", strange.status === 404 && strange.text === missing.text, strange.text);
  check("21 another organization's directory is closed", (await cleo.ask(`/api/people/workspace/${orgId}`)).status >= 400 && (await cleo.ask(`/people/workspace/${orgId}`)).text.includes(ben.email) === false);

  // 9 to 11: contacts.
  const external = `vera-${tag}@client.test`;
  r = await ada.post("/api/people", { name: "Vera Client", emailAddress: external, organization: "Client AB", title: "Buyer", website: "client.test", note: `secret-${tag}` });
  const vera = r.json.contactId;
  check("9  an external contact is created", r.status < 300 && Boolean(vera), r.json);
  r = await ada.ask(`/api/people/${vera}`, "PATCH", { title: "Head of buying" });
  check("10 and edited", r.status === 200 && (await ada.card(vera)).json.data.title === "Head of buying", r.json);
  await ada.post(`/api/people/${vera}/ops`, { op: "archive", value: true });
  const gone = !(await ada.ask("/api/people?q=Vera")).text.includes(external);
  await ada.post(`/api/people/${vera}/ops`, { op: "archive", value: false });
  check("11 archived and restored", gone && (await ada.ask("/api/people?q=Vera")).text.includes(external));
  check("19 the private note is only the owner's", (await ada.ask(`/people/${vera}?tab=notes`)).text.includes(`secret-${tag}`) && !(await ben.ask(`/people/${vera}?tab=notes`)).text.includes(`secret-${tag}`));
  check("22 search shows nobody else's contacts", (await ben.find("Vera")).length === 0 && (await cleo.find("Vera")).length === 0 && (await ben.card(vera)).status === 404);
  await ada.post("/api/people/shares", { contactId: vera, organizationId: orgId, shared: true });
  r = await ben.find("Vera Client");
  check("   shared with the organization, a colleague finds the card without the note", r.length === 1 && !(await ben.card(r[0].ref)).text.includes("secret-"), r);
  check("   and another organization does not", (await cleo.find("Vera Client")).length === 0);
  check("   sharing into an organization one isn't in is refused", (await ada.post("/api/people/shares", { contactId: vera, organizationId: otherId, shared: true })).status >= 400);

  // 12, 13, 15: from a contact with history to a connected account.
  const cleoContact = (await ada.post("/api/people", { name: "C. Marchetti", emailAddress: cleo.email, note: "Met in Turin" })).json.contactId;
  check("   being in an address book opens nothing", (await cleo.card(`u_${ada.id}`)).status === 404 && (await cleo.find("Ada")).length === 0);
  r = await ada.post("/api/people/invitations", { action: "invite", ref: cleoContact, message: "Shall we connect?" });
  const token = (r.json.link ?? "").split("/connect/")[1];
  check("12 an invitation to connect is made", Boolean(token), r.json);
  check("   it can't be answered by the inviter", (await ada.post("/api/people/invitations", { action: "answer", token, accept: true })).status >= 400);
  r = await cleo.post("/api/people/invitations", { action: "answer", token, accept: true });
  check("   and accepted", r.status === 200, r.json);
  r = await ada.card(cleoContact);
  check("13 the contact now is the right account, verified", r.json.data?.verified && r.json.data.relation === "connection" && r.json.data.contact?.id === cleoContact, r.json);
  check("   one person in search, not two", (await ada.find("Marchetti")).length === 1);
  check("15 linking kept the history", (await ada.ask(`/people/${cleoContact}?tab=notes`)).text.includes("Met in Turin"));
  check("   the connection is mutual", (await cleo.card(`u_${ada.id}`)).json.data?.relation === "connection");
  check("   and shows no colleagues", (await cleo.find("Lindqvist")).length === 0);
  r = await ada.ask(`/api/people/${cleoContact}/timeline`);
  check("17 the timeline shows the acceptance", /accepted|connected/i.test(r.text), r.text);

  // 14: duplicates.
  await ada.post("/api/people", { name: "Vera Client", emailAddress: `vera-${tag}@home.test`, organization: "Client AB" });
  check("14 likely duplicates are suggested, nothing is merged", (await ada.ask("/people/duplicates")).text.includes(`vera-${tag}@home.test`) && (await ada.ask("/api/people?q=Vera")).json.contacts?.length === 2);

  // 16: titles and teams.
  await ben.post(`/api/people/workspace/${orgId}`, { action: "title", userId: ben.id, title: "Bridge lead" });
  await ada.post(`/api/people/workspace/${orgId}`, { action: "save-team", name: "Bridges" });
  r = await ada.ask(`/api/people/workspace/${orgId}`);
  check("16 the organization shows members, titles and teams", r.text.includes("Bridge lead") && r.text.includes("Bridges") && r.text.includes(ben.email), r.text);
  check("   members can't make teams", (await ben.post(`/api/people/workspace/${orgId}`, { action: "save-team", name: "Mine" })).status >= 400);

  // 18: insights and context from real records.
  r = await ada.post("/api/communicate/conversations", { kind: "direct", userId: ben.id, organizationId: orgId });
  const chat = r.json.data?.id ?? r.json.id;
  await ada.post(`/api/communicate/conversations/${chat}/messages`, { body: "Hello Ben", clientId: `c-${tag}-000001` });
  const meeting = (await ada.post("/api/meetings", { title: "Bridge review", kind: "one-on-one" })).json.meeting;
  r = await ada.post("/api/people/meet", { meetingId: meeting?.id, ref: `u_${ben.id}` });
  check("   Meet now lets the person in and tells them", r.status === 200 && r.json.told === true, r.json);
  check("   nobody can invite into a meeting that isn't theirs", (await cleo.post("/api/people/meet", { meetingId: meeting?.id, ref: `u_${ada.id}` })).status >= 400);
  r = await ada.ask(`/api/people/card?ref=u_${ben.id}&context=1`);
  check("18 the card's context names the real conversation", r.text.includes("chat") || r.text.includes("Bridge review"), r.text);
  check("   nothing is invented for a person without records", !/"last":\{/.test((await ada.ask(`/api/people/card?ref=${vera}&context=1`)).text));

  // Ending things.
  await cleo.post("/api/people/invitations", { action: "disconnect", ref: `u_${ada.id}` });
  check("   disconnecting closes the profile, the contact stays", (await cleo.card(`u_${ada.id}`)).status === 404 && (await ada.card(cleoContact)).status === 200);
  const nobody = new Person("Nobody", "none");
  check("   signed out, nothing answers", (await nobody.card(`u_${ada.id}`)).status === 401 && (await nobody.ask("/api/people/search?q=Ada")).status === 401 && (await nobody.ask("/api/people/address-books")).status === 401);

  // 25: the other modules answer.
  const pages = ["/home", "/inbox", "/calendar", "/meetings", "/communicate", "/memory", "/people", "/people/invitations", "/people/import", `/people/workspace/${orgId}`, "/settings/profile", "/settings/members", `/communicate/${chat}`];
  const answers = await Promise.all(pages.map((path) => ada.ask(path)));
  check("25 every module opens", answers.every((a) => a.status === 200), pages.map((path, i) => `${path} ${answers[i].status}`).filter((line) => !line.endsWith(" 200")).join(", "));
} catch (error) {
  check("the run finished", false, String(error?.stack ?? error));
} finally {
  if (keep) writeFileSync(keep, JSON.stringify(made.map(({ id, name, email, password }) => ({ id, name, email, password }))));
  else await Promise.all(made.map((user) => admin.auth.admin.deleteUser(user.id)));
  console.log(failures ? `${failures} failed` : "all passed");
  process.exit(failures ? 1 : 0);
}
