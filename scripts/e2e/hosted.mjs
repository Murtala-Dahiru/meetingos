/**
 * Walks through MeetingOS as two people and a guest would, in a real browser,
 * against any address. Made for the check after a deployment:
 *
 *   node scripts/e2e/hosted.mjs https://<the site> [folder for pictures] [--accounts=admin|sign-up] [--part=pages|actions]
 *
 * --accounts=sign-up registers through the form, which needs "Confirm email"
 * off in Supabase; the default makes confirmed throwaway accounts with the
 * admin key, set up like fresh registrations. They and everything they made
 * are deleted at the end. A second address (--other=) is a second server
 * instance, to check that live news crosses between them.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { openBrowser, wait } from "./browser.mjs";

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const [origin, folder] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!/^https:\/\/[^/]+$|^http:\/\/localhost:\d+$/.test(origin ?? "")) throw new Error("Name the address without a path.");
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const tag = randomBytes(3).toString("hex");
const profile = mkdtempSync(path.join(tmpdir(), "hosted-e2e-"));
const browser = await openBrowser({ exe: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", profile, port: 9351 + Math.floor(Math.random() * 200) });
const accounts = [];
let failed = 0;
const began = Date.now();
const step = async (title, work) => {
  const start = Date.now();
  try {
    const note = await work();
    console.log(`ok    ${title} (${((Date.now() - start) / 1000).toFixed(1)} s)${note ? `  ${note}` : ""}`);
    return true;
  } catch (error) {
    failed++;
    console.log(`FAIL  ${title}\n      ${String(error?.message ?? error).slice(0, 700)}`);
    return false;
  }
};
const must = (what, ok, detail) => {
  if (!ok) throw new Error(`${what}${detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 300)}`}`);
};
const api = (who, url, body, method = body ? "POST" : "GET") =>
  who.run(`fetch(${JSON.stringify(url)},${JSON.stringify({ method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) })}).then(async(r)=>({status:r.status,body:await r.json().catch(()=>null)}))`);
const at = (who, start, seconds = 60) => who.until(`the address ${start}`, `location.pathname.startsWith(${JSON.stringify(start)})`, seconds);
const BROKEN = /couldn.t (be )?load|could not load|an unexpected error|no connection|failed to load|something went wrong/i;
/** Opens a page, waits until its content stopped changing, and refuses any sign of failure. */
async function open(who, url) {
  await who.go(origin + url);
  await who.until(`${url} to be there`, `document.readyState==='complete'&&location.pathname===${JSON.stringify(url)}&&!!document.querySelector('main h1,main h2,h1')`, 45);
  let before = "";
  for (let i = 0; i < 12; i++) {
    await wait(400);
    const now = await who.text();
    if (now === before && !/^\s*$/.test(now)) break;
    before = now;
  }
  const broken = BROKEN.exec(before);
  must(`${url} shows a failure`, !broken, broken && before.slice(Math.max(0, broken.index - 80), broken.index + 160));
}
const picture = async (who, name) => (folder ? who.shot(path.join(folder, `${name}.png`)) : undefined);

async function account(name) {
  const email = `mo-hosted-${name.toLowerCase()}-${tag}@meetingos-test.invalid`, password = `Tt9${randomBytes(9).toString("hex")}`;
  const who = await browser.person(name, { origin });
  if (flags.accounts === "sign-up") {
    accounts.push(email);
    await who.go(`${origin}/sign-up`);
    for (const [field, value] of [["sign-up-name", `${name} Tester`], ["sign-up-email", email], ["sign-up-password", password], ["sign-up-confirm", password]]) await who.type(`#${field}`, value);
    await who.press("Create account");
  } else {
    const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: `${name} Tester`, onboarding: { status: "pending", step: "profile" } } });
    if (error) throw error;
    accounts.push(email);
    await signIn(who, email, password);
  }
  return Object.assign(who, { email, password });
}
async function signIn(who, email, password) {
  await who.go(`${origin}/sign-in`);
  await who.type("input[type=email]", email);
  await who.type("input[type=password]", password);
  await who.key("Enter");
}

let ada, ben, org, meeting;
try {
  await step(`A  ${flags.accounts === "sign-up" ? "registering" : "the first sign-in"} leads to the setup`, async () => {
    ada = await account("Ada");
    await at(ada, "/onboarding");
    await ada.says("How should people see you?");
    await picture(ada, "onboarding");
  });
  await step("A  a refresh stays in the setup, and no address leads around it", async () => {
    await ada.reload();
    await wait(1500);
    await ada.says("How should people see you?");
    await ada.go(`${origin}/home`);
    await wait(1500);
    await at(ada, "/onboarding");
  });
  await step("A  the three steps are saved; after a refresh in between it goes on where it was", async () => {
    await ada.says("How should people see you?");
    await ada.press("Continue");
    await ada.says("Where do you work?");
    await ada.reload();
    await wait(1500);
    await ada.says("Where do you work?");
    await ada.press("Continue");
    await ada.until("the last step", "[...document.querySelectorAll('button')].some((b)=>b.textContent.includes('Open MeetingOS'))");
    await ada.press("Open MeetingOS");
    await at(ada, "/home");
  });

  if (flags.part !== "actions") for (const url of ["/home", "/calendar", "/meetings", "/inbox", "/communicate", "/people", "/memory", "/settings", "/settings/profile", "/settings/security", "/settings/notifications", "/calendar/scheduling"]) {
    await step(`C  ${url} loads, and again after a refresh`, async () => {
      await open(ada, url);
      await picture(ada, url.slice(1).replaceAll("/", "-"));
      await open(ada, url);
    });
  }

  if (flags.part !== "pages") {
  await step("E  an event made in the calendar is there after a refresh", async () => {
    await open(ada, "/calendar");
    await ada.press("Create event");
    await ada.type("textarea[placeholder='Add a title']", `Launch review ${tag}`);
    await ada.run("document.querySelector(\"textarea[placeholder='Add a title']\").form.requestSubmit()");
    await ada.until("the editor to close", "!document.querySelector(\"textarea[placeholder='Add a title']\")", 30);
    await open(ada, "/calendar");
    await ada.says(`Launch review ${tag}`);
  });
  await step("E  search finds it, and an edit stays", async () => {
    const found = await api(ada, `/api/calendar/search?q=${encodeURIComponent(`Launch review ${tag}`)}`);
    const event = JSON.stringify(found.body).match(/"id":"([a-z0-9]{20,})"/)?.[1];
    must("the search didn't find it", event, found);
    ada.event = event;
    await ada.go(`${origin}/calendar?event=${event}`);
    await ada.says("Launch review");
    await wait(1000); // The panel slides in.
    await ada.press("Edit event");
    await ada.type("textarea[placeholder='Add a title']", `Launch moved ${tag}`);
    await ada.run("document.querySelector(\"textarea[placeholder='Add a title']\").form.requestSubmit()");
    await ada.until("the editor to close", "!document.querySelector(\"textarea[placeholder='Add a title']\")", 30);
    const again = await api(ada, `/api/calendar/events/${event}`);
    must("the new title wasn't kept", JSON.stringify(again.body).includes(`Launch moved ${tag}`), again);
  });

  await step("F  a meeting is made and has a link on this address", async () => {
    const made = await api(ada, "/api/meetings", { title: `Hosted check ${tag}`, startUtc: new Date(Date.now() + 5 * 60_000).toISOString(), durationMinutes: 30, timeZone: "UTC" });
    must("not made", made.status === 200 && made.body?.ok, made);
    meeting = made.body.meeting.id;
    await open(ada, "/meetings");
    await ada.says(`Hosted check ${tag}`);
  });
  let link;
  await step("F  copying puts the link on the clipboard, and a guest in another browser opens it", async () => {
    const access = await api(ada, `/api/meetings/${meeting}/access`);
    must("no link", access.body?.path, access);
    link = origin + access.body.path;
    await ada.run(`document.querySelector('[aria-label*="Hosted check ${tag}"]')?.focus()`);
    const menu = await ada.run(`(()=>{const e=[...document.querySelectorAll('button[aria-haspopup=menu]')].find((b)=>(b.getAttribute('aria-label')??'').includes('Hosted check ${tag}'));return e?.getAttribute('aria-label')??null})()`);
    must("the meeting has no menu", menu);
    await ada.press(menu);
    await ada.press("Copy the meeting link");
    await ada.says("is copied", 20);
    const text = await ada.run("navigator.clipboard.readText()");
    must("the clipboard has something else", text === link, { text, link });
    const guest = await browser.person("Guest", { origin });
    await guest.go(text);
    await guest.says(`Hosted check ${tag}`, 45);
    must("the guest was asked to sign in", !(await guest.run("location.pathname")).startsWith("/sign-in"));
    await picture(guest, "guest-join");
    const inside = await api(guest, `/api/meetings/${meeting}/workspace`);
    must("the guest reads the meeting before being let in", inside.status !== 200, inside);
    await guest.close();
  });
  await step("F  it also copies where the browser has no clipboard interface", async () => {
    await open(ada, "/meetings");
    await ada.run("Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined});window.__copied=null;document.addEventListener('copy',()=>{window.__copied=document.activeElement?.value??String(getSelection())},true)");
    const menu = await ada.run(`[...document.querySelectorAll('button[aria-haspopup=menu]')].find((b)=>(b.getAttribute('aria-label')??'').includes('Hosted check ${tag}'))?.getAttribute('aria-label')`);
    await ada.press(menu);
    await ada.press("Copy the meeting link");
    await ada.says("is copied", 20);
    must("something else was copied", (await ada.run("window.__copied")) === link, await ada.run("window.__copied"));
  });
  await step("F  is live video set up here?", async () => {
    await open(ada, "/home");
    const joined = await api(ada, "/api/meetings/join", { meetingId: meeting, displayName: "Ada Tester" });
    must("no", joined.body?.ok === true, joined);
    return "yes";
  });

  await step("G  a second person joins the organization by invitation", async () => {
    ben = await account("Ben");
    await at(ben, "/onboarding");
    await api(ben, "/api/onboarding", { step: "later" });
    const made = await api(ada, "/api/orgs", { name: `Hosted ${tag}` });
    org = made.body?.data?.id;
    must("no organization", org, made);
    const invitation = await api(ada, `/api/orgs/${org}/invitations`, { email: ben.email, role: "member" });
    const url = invitation.body?.data?.inviteUrl;
    must("the invitation link is on another address", url?.startsWith(origin), url?.replace(/invite\/.*/, "invite/…") ?? invitation);
    const joined = await api(ben, "/api/invitations/accept", { token: url.split("/").pop() });
    must("not joined", joined.status === 200, joined);
  });
  let talkId;
  await step("G  a message arrives in the other browser and stays", async () => {
    const people = await api(ben, "/api/people/me");
    const talk = await api(ada, "/api/communicate/conversations", { kind: "direct", userId: people.body?.data?.id ?? (await userId(ben.email)) });
    const id = talk.body?.data?.id ?? talk.body?.data?.conversationId;
    must("no conversation", id, talk);
    talkId = id;
    await ben.go(`${origin}/communicate/${id}`);
    await wait(4000);
    const start = Date.now();
    const sent = await api(ada, `/api/communicate/conversations/${id}/messages`, { clientId: randomBytes(12).toString("hex"), body: `Good morning ${tag}` });
    must("not sent", sent.status === 200, sent);
    await ben.says(`Good morning ${tag}`, 30);
    const took = Date.now() - start;
    await ben.reload();
    await wait(1500);
    await ben.says(`Good morning ${tag}`, 40);
    return `arrived within ${(took / 1000).toFixed(1)} s`;
  });
  await step("G  a file sent in the conversation reaches the other person, and nobody else", async () => {
    const words = `Attachment ${tag}`;
    const permit = await api(ada, "/api/communicate/files", { conversationId: talkId, fileName: "notes.txt", sizeBytes: words.length });
    const { fileId, uploadUrl, contentType } = permit.body?.data ?? {};
    must("no permission to upload", uploadUrl, permit.status);
    // The way the browser does it: straight to storage, under the page's security policy.
    const put = await ada.run(`fetch(${JSON.stringify(uploadUrl)},{method:'PUT',headers:{'Content-Type':${JSON.stringify(contentType)}},body:${JSON.stringify(words)}}).then((r)=>r.status)`);
    must("storage refused it", put === 200, put);
    const kept = await api(ada, `/api/communicate/files/${fileId}`, {});
    must("not kept", kept.status === 200, kept);
    const sent = await api(ada, `/api/communicate/conversations/${talkId}/messages`, { clientId: randomBytes(12).toString("hex"), body: "", fileIds: [fileId] });
    must("not sent", sent.status === 200, sent);
    const read = await ben.run(`fetch("/api/communicate/files/${fileId}").then(async(r)=>[r.status,await r.text()])`);
    must("the other person can't read it", read[0] === 200 && read[1] === words, read);
    const eve = await account("Eve");
    await at(eve, "/onboarding");
    const refused = [await api(eve, `/api/communicate/files/${fileId}`), await api(eve, `/api/communicate/conversations/${talkId}/messages`)].map((a) => a.status);
    must("an outsider got in", refused.every((status) => [401, 403, 404].includes(status)), refused);
    must("a visitor got in", (await fetch(`${origin}/api/communicate/files/${fileId}`, { redirect: "manual" })).status === 401);
    await eve.close();
  });
  await step("H  somebody else's meeting, event and organization stay shut", async () => {
    const answers = [
      await api(ben, `/api/meetings/${meeting}/workspace`),
      await api(ben, `/api/calendar/events/${ada.event}`),
      await api(ben, `/api/orgs/${org}`, { name: "Taken over" }, "PATCH"),
      await api(ben, `/api/orgs/${org}/audit`),
    ];
    must("something opened", answers.every((a) => [401, 403, 404].includes(a.status)), answers.map((a) => a.status));
  });
  if (flags.other) await step("L  news of a meeting crosses to another server instance", async () => {
    const cookies = (await ada.call("Network.getCookies", { urls: [origin] })).cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const stream = await fetch(`${flags.other}/api/meetings/${meeting}/workspace/events`, { headers: { cookie: cookies }, signal: AbortSignal.timeout(40_000) });
    must("no stream", stream.status === 200, stream.status);
    let heard = "";
    void (async () => { for await (const chunk of stream.body) heard += Buffer.from(chunk).toString(); })().catch(() => undefined);
    await wait(4000);
    const op = await api(ada, `/api/meetings/${meeting}/workspace/ops`, { type: "agenda.add", title: `Across ${tag}` });
    must("not added", op.status === 200, op);
    for (let i = 0; i < 40 && !heard.includes(`Across ${tag}`); i++) await wait(250);
    must("the other instance heard nothing", heard.includes(`Across ${tag}`), heard);
  });

  }
  if (flags.part !== "actions") {
  await step("I  without a connection it says so, and recovers", async () => {
    await open(ada, "/meetings");
    await ada.offline(true);
    const down = await ada.run("fetch('/api/home').then(()=>'answered',()=>'refused')");
    must("still connected", down === "refused", down);
    await ada.offline(false);
    await open(ada, "/meetings");
  });
  await step("J  on a phone nothing is wider than the screen", async () => {
    await ada.size(390, 844, true);
    for (const url of ["/home", "/calendar", "/meetings", "/communicate", "/settings/profile"]) {
      await open(ada, url);
      const over = await ada.run("document.documentElement.scrollWidth-innerWidth");
      must(`${url} is too wide`, over <= 1, over);
      await picture(ada, `phone${url.replaceAll("/", "-")}`);
    }
    await ada.size(1280, 800);
  });
  }
  await step("B  signing out closes the app, a wrong password is refused, the right one comes back without the setup", async () => {
    await api(ada, "/api/auth/sign-out", {});
    await ada.go(`${origin}/home`);
    await at(ada, "/sign-in");
    await signIn(ada, ada.email, "Wrong1password");
    await ada.says("doesn't match", 20).catch(() => ada.says("doesn’t match", 5));
    await signIn(ada, ada.email, ada.password);
    await at(ada, "/home");
  });
  for (const who of [ada, ben].filter(Boolean)) if (who.errors.length) { failed++; console.log(`FAIL  ${who.name}'s browser reported errors\n      ${[...new Set(who.errors)].join("\n      ").slice(0, 900)}`); }
} catch (error) {
  failed++;
  console.log("FAIL  the run ended early\n     ", String(error?.message ?? error).slice(0, 500));
} finally {
  if (org && ada) await api(ada, `/api/orgs/${org}`, { confirmName: `Hosted ${tag}`, name: `Hosted ${tag}` }, "DELETE").catch(() => undefined);
  await browser.close();
  for (const email of accounts) {
    const id = await userId(email);
    const { error } = id ? await admin.auth.admin.deleteUser(id) : {};
    if (error) console.log(`An account is left: ${email}`);
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
async function userId(email) {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  return data.users.find((user) => user.email === email)?.id;
}
console.log(`${((Date.now() - began) / 1000).toFixed(0)} s`);
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
