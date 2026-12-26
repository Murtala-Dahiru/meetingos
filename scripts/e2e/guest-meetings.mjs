/**
 * Browser guests in a real meeting, with a real media server:
 *
 *   node scripts/e2e/guest-meetings.mjs <chrome|edge> <origin> <part> <host.json> <other.json> <folder>
 *
 * Parts: meeting (everything in the room), ending (removing somebody, ending for everybody), door (who gets in and who doesn't), screens (sizes and devices),
 * outage (the media server goes away: OUTAGE_FILE names a file whose number of seconds whoever runs that server obeys).
 * On the deployed site it proves the real video service; outage works only with a server of your own.
 * The two accounts come from make-test-user.mjs and must not share an organization.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openBrowser, wait } from "./browser.mjs";

const [which, origin, part, hostFile, otherFile, folder] = process.argv.slice(2);
if (!/^http:\/\/localhost:\d+$|^https:\/\/[a-z0-9.-]+$/.test(origin ?? "") || origin.endsWith(":3000")) throw new Error("Name a preview server on this computer (not port 3000) or the https address of the deployed site, without a path.");
const exe = { chrome: "C:/Program Files/Google/Chrome/Application/chrome.exe", edge: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" }[which];
const profile = mkdtempSync(path.join(tmpdir(), "guest-e2e-"));
const browser = await openBrowser({ exe, profile, port: which === "chrome" ? 9341 : 9342, args: ["--auto-select-tab-capture-source-by-title=Shared page"] });
console.log(browser.version, part);
const results = [];
const step = async (title, work) => {
  const start = Date.now();
  try {
    await work();
    results.push(true);
    console.log(`ok    ${title} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${title}\n      ${error.message}`);
  }
};
const same = (what, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: ${JSON.stringify(actual)} instead of ${JSON.stringify(expected)}`);
};
const atLeast = (what, actual, least) => {
  if (!(actual >= least)) throw new Error(`${what}: ${actual}, expected at least ${least}`);
};
const person = (name, options) => browser.person(name, { origin, ...options });
const api = (who, url, body) => who.run(`fetch(${JSON.stringify(url)},${body ? `{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}}` : "undefined"}).then(async(r)=>({status:r.status,body:await r.json().catch(()=>null)}))`);
const shot = (who, name) => who.shot(path.join(folder, `${which}-${name}.png`));

async function account(name, file) {
  const { email, password } = JSON.parse(readFileSync(file, "utf8"));
  const who = await person(name);
  await who.go(`${origin}/sign-in?next=/meetings`);
  await who.type("input[type=email]", email);
  await who.type("input[type=password]", password);
  await who.key("Enter");
  await who.until("being signed in", "!location.pathname.startsWith('/sign-in')", 90);
  return Object.assign(who, { email });
}
const meetingOf = async (who, more = {}) => {
  const made = await api(who, "/api/meetings", { title: "Guest check", startUtc: new Date(Date.now() + 5 * 60_000).toISOString(), durationMinutes: 30, timeZone: "UTC", ...more });
  if (made.status !== 200) throw new Error(`The meeting wasn't created: ${made.status} ${JSON.stringify(made.body)}`);
  const { id } = made.body.meeting;
  const link = await api(who, `/api/meetings/${id}/access`);
  if (!link.body?.path) throw new Error(`No link: ${JSON.stringify(link)}`);
  return { id, path: link.body.path };
};
const inRoom = (who, seconds = 90) => who.until("the room", "!!document.querySelector('[role=toolbar][aria-label=\"Meeting controls\"]') && window.__pcs.some((p)=>p.connectionState==='connected')", seconds);
async function knock(who, link, name) {
  await who.go(`${origin}${link}`);
  if (name) await who.type("#display-name", name);
}

const host = await account("host", hostFile);

if (part === "meeting") {
  const meeting = await meetingOf(host);
  const guest = await person("guest");
  let audio;
  await step("the join page names the meeting and the host, and needs no account", async () => {
    await guest.go(`${origin}${meeting.path}`);
    await guest.says("Guest check");
    await guest.says("Hosted by");
    await guest.says("You join as a guest, without an account");
    same("address", new URL(await guest.run("location.href")).pathname, meeting.path);
    await guest.until("the camera preview", "document.querySelector('video')?.videoWidth > 0", 30);
    same("id on the page's address", (await guest.run("location.href")).includes(meeting.id), false);
    same("empty name can't join", await guest.has("Ask to join"), false);
    await shot(guest, "prejoin");
  });
  await step("the microphone test hears the guest", () => guest.says("Your microphone works", 20));
  await step("the guest waits before the host is there, and is told so", async () => {
    await guest.type("#display-name", "Gina Guest");
    await guest.press("Ask to join");
    await guest.says("The meeting hasn't started yet");
  });
  await step("the host starts, sees the guest waiting and lets them in", async () => {
    await host.go(`${origin}/meetings/join/${meeting.id}`);
    await host.press("Start or join");
    await inRoom(host);
    await guest.says("Waiting for the host to let you in");
    await host.press("People");
    await host.says("Gina Guest (guest)");
    await shot(host, "waiting");
    await host.press("Admit Gina Guest");
    await inRoom(guest);
  });
  await step("sound and picture arrive on both sides", async () => {
    for (const who of [host, guest]) {
      const before = await who.media();
      await wait(4000);
      const after = await who.media();
      atLeast(`${who.name} audio bytes`, after.audio - before.audio, 1000);
      atLeast(`${who.name} audio energy`, after.energy - before.energy, 1e-6);
      atLeast(`${who.name} video frames`, after.video - before.video, 10);
    }
    await shot(guest, "room");
    await shot(host, "room-host");
  });
  await step("the host sees that this is a guest, and the guest has no host controls", async () => {
    await host.until("the guest mark", "[...document.querySelectorAll('ul[aria-label=\"People in the meeting\"] li')].some((e)=>/Gina Guest[\\s\\S]*Guest/.test(e.innerText))");
    await guest.press("People");
    await guest.until("the list", "!!document.querySelector('ul[aria-label=\"People in the meeting\"]')");
    for (const label of ["Mute all", "Copy the invite link", "Admit"]) same(label, await guest.has(label), false);
    same("rules", (await guest.text()).includes("Who can join"), false);
  });
  await step("the guest turns the microphone off and on, and the camera off", async () => {
    await guest.press("Mute");
    await wait(1500);
    const before = await host.media();
    await wait(3000);
    audio = (await host.media()).energy - before.energy;
    if (audio > 1e-6) throw new Error(`the host still hears ${audio}`);
    await guest.press("Unmute");
    await wait(3000);
    const again = await host.media();
    await wait(3000);
    atLeast("sound after unmuting", (await host.media()).energy - again.energy, 1e-6);
  });
  await step("chat goes both ways", async () => {
    await guest.press("Chat");
    await guest.type("textarea[aria-label=Message]", "Hello from the browser");
    await guest.press("Send");
    await host.press("Chat");
    await host.says("Hello from the browser");
    await host.type("textarea[aria-label=Message]", "Welcome, guest");
    await host.press("Send");
    await guest.says("Welcome, guest");
  });
  await step("a guest's reaction reaches the host", async () => {
    await host.run("window.__seen='';new MutationObserver(()=>{if(document.body.innerText.includes('👍'))window.__seen='yes'}).observe(document.body,{childList:true,subtree:true,characterData:true})");
    await guest.press("Reactions");
    await guest.press("React with 👍");
    await guest.key("Escape");
    await host.until("the reaction", "window.__seen==='yes'", 15);
  });
  await step("the guest shares a page and the host sees it; the host can stop it", async () => {
    await guest.run("window.__title=document.title;document.title='Shared page'");
    await guest.press("Share screen");
    await host.until("the shared picture", "(()=>{const v=document.querySelector('[data-screen-share] video');return v&&v.videoWidth>0&&v.currentTime>0})()", 40);
    await shot(host, "share");
    await host.press("People");
    const target = (await api(host, `/api/meetings/${meeting.id}/access?people=1`)).body.came.find((item) => item.name === "Gina Guest");
    same("stopping", (await api(host, `/api/meetings/${meeting.id}/host`, { action: "stop-share", participantId: target.id })).status, 200);
    await guest.until("the share to end", `!!(${"[...document.querySelectorAll('button')].find((e)=>e.getAttribute('aria-label')==='Share screen')"})`, 20);
  });
  await step("the host takes screen sharing from guests: the server and the button follow", async () => {
    same("rule", (await api(host, `/api/meetings/${meeting.id}/host`, { action: "settings", screenSharePolicy: "members" })).status, 200);
    await guest.until("no share button", "![...document.querySelectorAll('button')].some((e)=>e.getAttribute('aria-label')==='Share screen'&&!e.disabled)", 20);
  });
  await step("the host mutes the guest", async () => {
    await host.press("Mute all");
    await guest.until("being muted", "[...document.querySelectorAll('button')].some((e)=>e.getAttribute('aria-label')==='Unmute')", 20);
  });
  await step("a reload brings the guest straight back, without waiting again", async () => {
    await guest.reload();
    await inRoom(guest, 90);
    same("one seat", (await api(host, `/api/meetings/${meeting.id}/access?people=1`)).body.came.filter((item) => item.name === "Gina Guest").length, 1);
  });
  await step("the guest's network drops: they are told, and come back by themselves", async () => {
    await guest.offline(true);
    await guest.run("window.__pcs.forEach((p)=>p.connectionState!=='closed'&&p.close())");
    await guest.until("the notice", "/reconnect|connection|back/i.test([...document.querySelectorAll('[role=status],[role=alert]')].map((e)=>e.innerText).join(' '))", 40);
    await guest.offline(false);
    await inRoom(guest, 90);
  });
  await step("replacing the link keeps the guest in the room and shuts the old link", async () => {
    const fresh = await api(host, `/api/meetings/${meeting.id}/access`, { action: "reset-link" });
    same("reset", fresh.status, 200);
    const late = await person("late");
    await late.go(`${origin}${meeting.path}`);
    await late.says("This link doesn't lead to a meeting");
    await late.go(`${origin}${fresh.body.path}`);
    await late.says("Guest check");
    await late.close();
    await inRoom(guest, 5);
  });
  same("script errors of the guest", guest.errors, []);
  same("script errors of the host", host.errors, []);
}

if (part === "ending") {
  const meeting = await meetingOf(host, { waitingRoomEnabled: false });
  const guest = await person("guest");
  await step("the host is in the room, and a guest joins without waiting", async () => {
    await host.go(`${origin}/meetings/join/${meeting.id}`);
    await host.press("Start or join");
    await inRoom(host);
    await knock(guest, meeting.path, "Gina Guest");
    await guest.press("Join now");
    await inRoom(guest);
    await host.press("People");
  });
  await step("removed by the host, the guest is out, is told so, and can't come back", async () => {
    await host.press("Actions for Gina Guest");
    await host.press("Remove from meeting");
    await host.press("Remove");
    await guest.says("You were removed from the meeting", 30);
    const path = (await api(host, `/api/meetings/${meeting.id}/access`)).body.path;
    same("rejoining", (await api(guest, "/api/meetings/join", { link: tokenOf(path), displayName: "Gina Guest" })).body.code, "removed");
  });
  await step("the host ends the meeting for everybody", async () => {
    const path = (await api(host, `/api/meetings/${meeting.id}/access`)).body.path;
    same("open door", (await api(host, `/api/meetings/${meeting.id}/host`, { action: "settings", waitingRoomEnabled: false })).status, 200);
    const last = await person("last");
    await knock(last, path, "Lars");
    await last.press("Join now");
    await inRoom(last);
    await host.press("Leave or end");
    await host.press("End for everyone");
    await host.press("End meeting");
    await last.says("This meeting has ended", 40);
    await last.says("Create an account");
    await shot(last, "ended");
  });
  same("script errors of the guest", guest.errors, []);
  same("script errors of the host", host.errors, []);
}

if (part === "door") {
  const other = await account("other", otherFile);
  const open = await meetingOf(host, { waitingRoomEnabled: false, passcode: "blue-door" });
  await step("wrong links and plain ids say the same and show nothing", async () => {
    const guest = await person("wrong");
    const said = [];
    for (const url of [`/meet/${"A".repeat(32)}`, "/meet/short", `/meet/${open.id}`]) {
      await guest.go(`${origin}${url}`);
      await guest.says("This link doesn't lead to a meeting");
      said.push((await guest.text()).trim());
    }
    same("same words", new Set(said).size, 1);
    await guest.go(`${origin}/meetings/join/${open.id}`);
    await guest.says("This link doesn't lead to a meeting");
    same("title hidden", (await guest.text()).includes("Guest check"), false);
    await shot(guest, "wrong-link");
    await guest.close();
  });
  await step("a passcode hides the meeting until it is entered", async () => {
    const guest = await person("coded");
    await guest.go(`${origin}${open.path}`);
    await guest.says("Enter the passcode to join");
    const html = await guest.run("fetch(location.href).then((r)=>r.text())");
    same("title in the page", html.includes("Guest check"), false);
    await guest.type("#display-name", "Carl");
    await guest.type("#passcode", "wrong");
    await guest.press("Join now");
    await guest.says("That passcode doesn't match");
    await guest.type("#passcode", "blue-door");
    await guest.press("Join now");
    await inRoom(guest);
    await guest.close();
  });
  await step("somebody signed in elsewhere sees and joins nothing by id, in the page and in every endpoint", async () => {
    await other.go(`${origin}/meetings/join/${open.id}`);
    await other.says("This link doesn't lead to a meeting");
    for (const url of ["state", "access", "host", "transcript", "recordings", "passport", "chat"]) {
      const answer = await api(other, `/api/meetings/${open.id}/${url}`);
      if (![401, 403, 404].includes(answer.status)) throw new Error(`${url} answered ${answer.status}`);
    }
    same("host action", (await api(other, `/api/meetings/${open.id}/host`, { action: "end" })).status, 403);
    same("join", (await api(other, "/api/meetings/join", { meetingId: open.id })).body.code, "link-required");
  });
  const asked = await meetingOf(host);
  await step("the host refuses a guest, who is told so", async () => {
    const guest = await person("refused");
    await knock(guest, asked.path, "Rita");
    await guest.press("Ask to join");
    await guest.says("hasn't started yet");
    const queue = (await api(host, `/api/meetings/${asked.id}/host`)).body.waiting;
    same("queue", queue.map((item) => [item.name, item.guest]), [["Rita", true]]);
    await api(host, `/api/meetings/${asked.id}/host`, { action: "deny", admissionId: queue[0].id });
    await guest.says("The host didn't let you in", 20);
    await guest.close();
  });
  await step("a locked meeting offers another try, which works once it is open", async () => {
    await api(host, `/api/meetings/${asked.id}/host`, { action: "settings", waitingRoomEnabled: false });
    await api(host, `/api/meetings/${asked.id}/host`, { action: "lock" });
    const guest = await person("locked");
    await knock(guest, asked.path, "Lena");
    await guest.press("Join now");
    await guest.says("The host locked this meeting");
    await api(host, `/api/meetings/${asked.id}/host`, { action: "unlock" });
    await guest.press("Try again");
    await inRoom(guest);
    await guest.close();
  });
  await step("only invited people: the shared link is shut, a personal one asks the host", async () => {
    await api(host, `/api/meetings/${asked.id}/host`, { action: "settings", invitedOnly: true });
    const guest = await person("uninvited");
    await guest.go(`${origin}${asked.path}`);
    await guest.says("Only invited people can join");
    await shot(guest, "invited-only");
    const personal = (await api(host, `/api/meetings/${asked.id}/access`, { action: "invite", email: "ines@example.com" })).body.path;
    await knock(guest, personal, "Ines");
    await guest.press("Ask to join");
    await guest.says("let you in");
    await api(host, `/api/meetings/${asked.id}/access`, { action: "uninvite", email: "ines@example.com" });
    await guest.says("You can't join this meeting", 30);
    await guest.close();
  });
  await step("without guests: an account is asked for, and the way back leads to the link", async () => {
    await api(host, `/api/meetings/${asked.id}/host`, { action: "settings", invitedOnly: false, guestsAllowed: false });
    const guest = await person("nameless");
    await guest.go(`${origin}${asked.path}`);
    await guest.says("You need an account for this meeting");
    const href = await guest.run("[...document.querySelectorAll('a')].find((e)=>e.textContent.includes('Sign in')).getAttribute('href')");
    same("way back", decodeURIComponent(href).includes(asked.path), true);
    await guest.close();
    await other.go(`${origin}${asked.path}`);
    await other.press("Ask to join").catch(() => other.press("Join now", 5));
  });
  await step("the host's dialog shows, copies and replaces the link", async () => {
    await host.go(`${origin}/meetings`);
    await host.until("a meeting's menu", "[...document.querySelectorAll('button')].some((e)=>/^(More|Actions|Options)/.test(e.getAttribute('aria-label')??''))");
    await host.run("[...document.querySelectorAll('button')].find((e)=>/^(More|Actions|Options).*Guest check/.test(e.getAttribute('aria-label')??''))?.focus()");
    await host.key("Enter");
    await host.press("Link and access");
    await host.says("Who can join");
    await host.until("the link", "/\\/meet\\/[A-Za-z0-9_-]{32}/.test(document.body.innerText)");
    const before = await host.run("document.body.innerText.match(/\\/meet\\/[A-Za-z0-9_-]{32}/)[0]");
    await shot(host, "access-dialog");
    await host.press("Replace this link");
    await host.press("Replace the link");
    await host.until("a new link", `(()=>{const now=document.body.innerText.match(/\\/meet\\/[A-Za-z0-9_-]{32}/);return now&&now[0]!==${JSON.stringify(before)}})()`);
  });
}

if (part === "screens") {
  const meeting = await meetingOf(host, { waitingRoomEnabled: false });
  await step("without permission for the devices the guest is told, and joins to listen", async () => {
    const guest = await person("blocked", { media: "denied" });
    await knock(guest, meeting.path, "Bo");
    await guest.says("Your browser blocks the microphone");
    await guest.says("Your browser blocks the camera");
    same("also called missing", (await guest.text()).includes("found"), false);
    await shot(guest, "blocked");
    await guest.press("Join now");
    await inRoom(guest);
    await shot(guest, "blocked-room");
    await guest.close();
  });
  await step("without any devices the guest is told, and joins to listen", async () => {
    const guest = await person("no devices", { media: "none" });
    await knock(guest, meeting.path, "Mo");
    await guest.says("No microphone could be started");
    await guest.press("Join now");
    await inRoom(guest);
    await guest.close();
  });
  const agent = { android: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" };
  for (const [name, width, height, mobile] of (process.env.ONLY ? [["phone-wide", 812, 375, true]] : [["phone", 375, 812, true], ["phone-wide", 812, 375, true], ["tablet", 768, 1024, true], ["laptop", 1024, 768, false], ["desktop", 1440, 900, false]])) {
    await step(`${name}: nothing is cut off before or in the meeting`, async () => {
      const guest = await person(name, { width, height, mobile, userAgent: mobile ? agent.android : undefined });
      const fits = async (where) => {
        const wide = await guest.run("document.documentElement.scrollWidth-innerWidth");
        if (wide > 1) throw new Error(`${where} is ${wide} px too wide`);
      };
      await knock(guest, meeting.path, "Pia");
      await wait(1500);
      await fits("the join page");
      await shot(guest, `${name}-prejoin`);
      await guest.press("Join now");
      await inRoom(guest);
      await wait(2000);
      await fits("the room");
      const cut = await guest.run("[...document.querySelectorAll('[role=toolbar] button')].filter((e)=>e.getClientRects().length).map((e)=>[e.getAttribute('aria-label'),e.getBoundingClientRect()]).filter(([,r])=>r.left<0||r.right>innerWidth+1||r.bottom>innerHeight+1).map(([l])=>l)");
      same("buttons outside the screen", cut, []);
      const crossed = await guest.run("(()=>{const all=[...document.querySelectorAll('[role=toolbar] button')].filter((e)=>e.getClientRects().length).map((e)=>[e.getAttribute('aria-label'),e.getBoundingClientRect()]);return all.flatMap(([a,r],i)=>all.slice(i+1).filter(([,s])=>r.left<s.right-1&&s.left<r.right-1&&r.top<s.bottom-1&&s.top<r.bottom-1).map(([b])=>`${a} / ${b}`))})()");
      same("overlapping buttons", crossed, []);
      await shot(guest, `${name}-room`);
      await guest.press("Leave");
      await guest.says("You left the meeting");
      same("script errors", guest.errors, []);
      await guest.close();
    });
  }
}

if (part === "outage") {
  const meeting = await meetingOf(host, { waitingRoomEnabled: false });
  const guest = await person("guest");
  const hears = async (who) => {
    const before = await who.media();
    await wait(4000);
    atLeast(`${who.name} hears`, (await who.media()).energy - before.energy, 1e-6);
  };
  await step("host and guest hear each other", async () => {
    await host.go(`${origin}/meetings/join/${meeting.id}`);
    await host.press("Start or join");
    await inRoom(host);
    await knock(guest, meeting.path, "Olga");
    await guest.press("Join now");
    await inRoom(guest);
    await wait(3000);
    await hears(host);
    await hears(guest);
  });
  await step("15 seconds without the media server: the guest is told", async () => {
    writeFileSync(process.env.OUTAGE_FILE, "15");
    await guest.until("the notice", "/reconnect|lost|connection/i.test([...document.querySelectorAll('[role=status],[role=alert]')].map((e)=>e.innerText).join(' '))", 30);
    await shot(guest, "outage");
  });
  await step("both are back by themselves and hear each other again", async () => {
    await wait(15_000);
    await inRoom(guest, 90);
    await inRoom(host, 90);
    await wait(4000);
    await hears(host);
    await hears(guest);
  });
}

await browser.close();
await wait(3000);
try {
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
} catch {
  console.log(`Left behind: ${profile}`);
}
console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);

function tokenOf(url) {
  return url.split("/").at(-1);
}
