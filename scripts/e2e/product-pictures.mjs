/**
 * Takes the pictures of the marketing site from the running product:
 *
 *   node scripts/e2e/product-pictures.mjs http://localhost:3012 preview_public <folder> [only]
 *
 * Needs Demo Mode, and LiveKit for `room`. 1440x900 at scale 2 = 2880x1800.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openBrowser, wait } from "./browser.mjs";

const [origin, schema, folder, only] = process.argv.slice(2);
if (!/^http:\/\/localhost:30(?!00)\d\d$/.test(origin ?? "")) throw new Error("Only a local preview server, never port 3000 (live data).");
const wanted = (name) => !only || only.split(",").includes(name);
const profile = mkdtempSync(path.join(tmpdir(), "pictures-"));
const browser = await openBrowser({ exe: "C:/Program Files/Google/Chrome/Application/chrome.exe", profile, port: 9365 });
const HIDE = "[title^='You are exploring MeetingOS']{display:none!important}*{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}*{caret-color:transparent!important}";
try {
  const maya = await browser.person("maya", { origin, width: 1440, height: 900 });
  await maya.go(`${origin}/sign-in`);
  await maya.until("the page", "document.readyState==='complete'");
  const signIn = await maya.run("fetch('/api/auth/demo-sign-in',{method:'POST'}).then(r=>r.status)");
  if (signIn !== 200) throw new Error(`Demo sign-in: ${signIn}`);
  const day = JSON.parse(execFileSync("node", ["scripts/e2e/sample-day.mjs", schema], { encoding: "utf8" }).trim().split("\n").at(-1));
  console.log(day);
  await maya.call("Emulation.setTimezoneOverride", { timezoneId: day.zone });
  const post = (who, url, body, method = "POST") => who.run(`fetch(${JSON.stringify(url)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}}).then(async r=>r.status+' '+(await r.text()).slice(0,300))`);
  console.log("organization", await post(maya, "/api/orgs/active", { organizationId: day.org }));
  console.log("setup", await post(maya, "/api/onboarding", { step: "preferences", hours: { days: [1, 2, 3, 4, 5], start: 540, end: 1020 }, followUpReminders: true }));
  const { slug } = await maya.run("fetch('/api/calendar/booking-profile').then(r=>r.json())");

  // The index behind Search is built on the first question.
  if (wanted("intelligence")) console.log("index", await post(maya, "/api/ai/memory", { action: "reindex" }));

  const take = async (who, name) => {
    await who.run(`(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(HIDE)};document.head.append(s);document.activeElement?.blur()})()`);
    await who.call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await wait(900);
    await who.shot(path.join(folder, `${name}.png`));
    await who.call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    console.log("taken", name);
  };
  const visit = async (who, name, url, ready = "true", act = async () => {}) => {
    if (!wanted(name)) return;
    try {
      await who.go(origin + url);
      await who.until(name, `location.href!=='about:blank'&&document.readyState==='complete'&&document.body.innerText.length>40&&!document.body.innerText.includes('Loading…')&&(${ready})`, 60);
      const busy = `[...document.querySelectorAll('[aria-busy=true],.animate-pulse')].find((e)=>e.getClientRects().length)?.outerHTML.slice(0,160)`;
      await who.until("content", `!(${busy})`, 12).catch(async () => console.log(`NOTE  ${name} still busy: ${await who.run(busy)}`));
      await wait(1500);
      await act();
      await wait(1500);
      await take(who, name);
    } catch (error) {
      console.log("FAIL", name, error.message.slice(0, 300));
    }
  };
  const person = await maya.run("fetch('/api/people?q=Sarah').then(r=>r.text()).then(t=>{const f=(v)=>{if(v&&typeof v==='object'){if(!Array.isArray(v)&&v.id&&v.name==='Sarah Chen')return v.id;for(const i of Object.values(v)){const h=f(i);if(h)return h}}};return f(JSON.parse(t))})");
  console.log({ slug, person });
  await visit(maya, "home", "/home");
  await visit(maya, "communicate", `/communicate/${day.pilot}`);
  await visit(maya, "inbox", "/inbox", "true", async () => {
    await maya.run("[...document.querySelectorAll('[data-conversation]')].find((e)=>e.innerText.includes('Sarah Chen')).click()");
    await wait(2500);
  });
  await visit(maya, "calendar", "/calendar");
  await visit(maya, "prepare", `/meetings/${day.next}`);
  await visit(maya, "record", `/meetings/${day.over}`);
  await visit(maya, "people", `/people/${person}`);
  await visit(maya, "intelligence", "/memory", "true", async () => {
    await maya.press("Search records");
    await maya.type("main input[type=search],main input[type=text],main input:not([type])", "Meridian");
    await maya.key("Enter");
    await wait(6000);
  });
  const visitor = await browser.person("visitor", { origin, width: 1440, height: 900 });
  // Chrome's test devices, under the names real ones have.
  await visitor.call("Page.addScriptToEvaluateOnNewDocument", { source: `{const all=navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);const names={videoinput:"Built-in camera",audioinput:"Built-in microphone",audiooutput:"Built-in speakers"};navigator.mediaDevices.enumerateDevices=async()=>(await all()).map((d)=>({deviceId:d.deviceId,groupId:d.groupId,kind:d.kind,label:d.label&&names[d.kind],toJSON(){return this}}))}` });
  await visitor.call("Emulation.setTimezoneOverride", { timezoneId: day.zone === "America/Chicago" ? "America/New_York" : "America/Chicago" });
  await visit(visitor, "booking", `/book/${slug}/intro-call`);
  if (wanted("guest") || wanted("room")) {
    const link = await maya.run(`fetch('/api/meetings/${day.next}/access').then(r=>r.json())`);
    console.log("link", JSON.stringify(link).slice(0, 200));
    writeFileSync(path.join(folder, "day.json"), JSON.stringify({ ...day, path: link.path }));
    await visit(visitor, "guest", link.path, "true", async () => {
      await visitor.type("#display-name", "Sarah Chen");
      await visitor.until("the camera", "document.querySelector('video')?.videoWidth > 0", 30);
      if (await visitor.has("Turn camera off")) await visitor.press("Turn camera off");
    });
    if (wanted("room")) {
      const inRoom = (who) => who.until("the room", `!!document.querySelector('[role=toolbar][aria-label="Meeting controls"]')&&window.__pcs.some((p)=>p.connectionState==='connected')`, 90);
      // The camera is Chrome's test pattern, so everybody joins with it off; only Sarah talks.
      const quiet = async (who, talks) => {
        await who.until("the camera", "document.querySelector('video')?.videoWidth > 0", 40);
        await who.press("Turn camera off");
        if (!talks) await who.press("Turn microphone off");
      };
      await maya.go(`${origin}/meetings/join/${day.next}`);
      await quiet(maya);
      await maya.press("Start or join");
      await inRoom(maya);
      await maya.press("People");
      for (const name of ["Sarah Chen", "David Okafor", "Tom Lindqvist"]) {
        const who = await browser.person(name, { origin });
        await who.go(origin + link.path);
        await who.type("#display-name", name);
        await quiet(who, name === "Sarah Chen");
        await who.press("Ask to join");
        await maya.press(`Admit ${name}`, 90);
        await inRoom(who);
      }
      await maya.press("Workspace");
      await maya.press("Start:", 15).catch(() => console.log("NOTE  no topic to start"));
      await maya.press("Change the view");
      await wait(500);
      console.log("views", await maya.run("[...document.querySelectorAll('[role^=menuitem]')].map((e)=>e.innerText.trim()).join(' | ')"));
      await maya.run("[...document.querySelectorAll('[role^=menuitem]')].find((e)=>/grid|gallery|everyone/i.test(e.innerText))?.click()");
      await wait(9000);
      if (await maya.has("Dismiss")) await maya.press("Dismiss");
      await take(maya, "room");
    }
  }
} finally {
  await browser.close();
  // Chrome on Windows outlives its launcher; end only the one with this profile.
  execFileSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0`]);
  await wait(1000);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    console.log(`NOTE  Chrome still held ${profile}; delete it later.`);
  }
}
