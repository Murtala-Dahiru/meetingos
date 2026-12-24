/**
 * Settings in a real browser: pictures, WCAG 2.2 A/AA, sideways scrolling and
 * page errors, or (`use`) what a person does with search, switches and history.
 *
 *   node scripts/e2e/settings-review.mjs <origin> <people.json> <folder> <width> <light|dark> [normal|larger] [who] [part/parts]
 *   node scripts/e2e/settings-review.mjs <origin> <people.json> <folder> use
 *
 * The initials and the key hint in the top bar trip label-content-name-mismatch
 * without being names of anything, so that one rule is left out there.
 * people.json comes from settings.mjs: 0 is a member, 1 the owner. Only for an isolated preview.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openBrowser, wait } from "./browser.mjs";

const [origin, people, folder, mode, theme = "light", textSize = "normal", who = "1", share = "1/1"] = process.argv.slice(2);
const [part, parts] = share.split("/").map(Number);
if (!/^http:\/\/localhost:30(?!00)\d\d$/.test(origin ?? "")) throw new Error("Only a local preview server, never port 3000 (live data).");
mkdirSync(folder, { recursive: true });
const person = JSON.parse(readFileSync(people, "utf8"))[Number(who)];
const axe = readFileSync(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const profile = mkdtempSync(path.join(tmpdir(), "settings-review-"));
const browser = await openBrowser({ exe: "C:/Program Files/Google/Chrome/Application/chrome.exe", profile, port: 9371 + part });
let problems = 0;
const say = (ok, name, detail = "") => {
  if (!ok) problems++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${String(detail).slice(0, 300)})`}`);
};
try {
  const setup = await browser.person("setup", { origin });
  await setup.go(`${origin}/sign-in`);
  await setup.until("the page", "document.readyState==='complete'");
  const post = (url, method, body) => setup.run(`fetch(${JSON.stringify(url)},{method:${JSON.stringify(method)},headers:{'content-type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}}).then(r=>r.status)`);
  if ((await post("/api/auth/sign-in", "POST", { email: person.email, password: person.password })) !== 200) throw new Error("Sign-in failed.");
  const orgs = await setup.run("fetch('/api/orgs').then(r=>r.json())");
  const org = orgs.data.memberships.find((item) => !item.personal);
  if (org) await post("/api/orgs/active", "POST", { organizationId: org.organizationId ?? org.id });
  await post("/api/settings/preferences", "PATCH", { theme: mode === "use" ? "light" : theme, textSize: mode === "use" ? "normal" : textSize });
  const { cookies } = await setup.call("Network.getCookies", { urls: [origin] });
  const open = async (label, width) => {
    const tab = await browser.person(label, { origin });
    await tab.call("Network.setCookies", { cookies: cookies.map(({ name, value }) => ({ name, value, url: origin, httpOnly: true })) });
    await tab.size(width, width < 500 ? 844 : 800, width < 500);
    return tab;
  };
  // Hidden copies of streamed parts don't count: what a person sees does.
  const ready = (tab) => tab.until("content", `(()=>{const seen=(q)=>[...document.querySelectorAll(q)].some(e=>e.getClientRects().length>0);return document.readyState==='complete'&&seen('h1')&&!seen('[aria-label="Loading settings"],[aria-busy=true]')})()`, 30);

  if (mode === "use") {
    const tab = await open("one", 1280);
    const visit = async (url) => (await tab.go(origin + url), await ready(tab), await wait(900));
    await visit("/settings");
    await tab.run("window.__same=1;document.querySelector('[role=combobox]').focus()");
    await tab.call("Input.insertText", { text: "quiet hours" });
    await wait(300);
    say(/Quiet hours/.test(await tab.run("document.querySelector('[role=listbox]')?.innerText??''")), "search finds quiet hours");
    for (const type of ["keyDown", "keyUp"]) await tab.call("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await tab.until("the setting", "document.getElementById('quiet-hours')?.dataset.found==='true'", 15);
    await wait(1200); // It glides there.
    const box = await tab.run("(()=>{const r=document.getElementById('quiet-hours').getBoundingClientRect();return{at:location.pathname+location.hash,seen:r.top>=0&&r.top<innerHeight,same:window.__same===1,focus:document.activeElement?.id}})()");
    say(box.at === "/settings/notifications#quiet-hours" && box.seen && box.focus === "quiet-hours", "Enter goes to the exact setting, in view and focused", JSON.stringify(box));
    say(box.same, "without loading the whole page again");
    await tab.run("history.back()");
    await tab.until("the overview", "location.pathname==='/settings'", 10);
    await tab.run("history.forward()");
    await tab.until("the page again", "location.pathname==='/settings/notifications'", 10);
    say(true, "back and forward work");

    await visit("/settings/people");
    await visit("/settings/notifications#quiet-hours");
    const direct = await tab.until("the jump", "(()=>{const e=document.getElementById('quiet-hours'),r=e.getBoundingClientRect();return document.activeElement===e&&r.top>=0&&r.top<innerHeight})()", 10).then(() => true, () => false);
    say(direct, "a link to one setting, opened directly, shows that setting");
    say(!/Saving|\bSaved\b/.test(await tab.run("document.body.innerText")), "opening a page doesn't claim to have saved anything");

    await visit("/settings/security");
    say(await tab.run("(()=>{const n=document.querySelector('nav[aria-label=Settings]').getBoundingClientRect(),r=document.querySelector('nav[aria-label=Settings] [aria-current=page]').getBoundingClientRect();return r.top>=n.top&&r.bottom<=n.bottom})()"), "the menu shows which page is open");

    const toggle = async (url, id) => {
      await visit(url);
      const state = "document.getElementById('" + id + "-switch').getAttribute('aria-checked')";
      await tab.until(`the switch ${id}`, "document.getElementById('" + id + "-switch')!==null", 15);
      const before = await tab.run(state);
      await tab.run(`document.getElementById('${id}-switch').click()`);
      await tab.until("saved", "/Saved/.test(document.body.innerText)", 15);
      await visit(url);
      const after = await tab.run(state);
      await tab.run(`document.getElementById('${id}-switch').click()`);
      await tab.until("saved", "/Saved/.test(document.body.innerText)", 15);
      say(before !== after, `the switch ${url}#${id} saves, says so, and is kept after loading again`, `${before} ${after}`);
    };
    await toggle("/settings/meetings", "join-camera");
    await toggle("/settings/accessibility", "motion");
    // A form saves only when asked to, with its own bar.
    await visit("/settings/people");
    const found = "document.getElementById('discoverable-switch').getAttribute('aria-checked')";
    const first = await tab.run(found);
    await tab.run("document.getElementById('discoverable-switch').click()");
    await tab.until("the save bar", "[...document.querySelectorAll('main button')].some(b=>/^Save/.test(b.innerText)&&b.getClientRects().length)", 10);
    await tab.run("[...document.querySelectorAll('main button')].find(b=>/^Save/.test(b.innerText)&&b.getClientRects().length).click()");
    await wait(2500);
    await visit("/settings/people");
    say((await tab.run(found)) !== first, "being found by username is saved with the form's own button");
    await toggle("/settings/calendar", "free-busy");
    await toggle("/settings/communicate", "read-receipts");
    await toggle("/settings/intelligence", "memory");
    await toggle("/settings/policies", "rule-recording");

    // A save that fails must never look saved.
    await visit("/settings/calendar");
    const was = await tab.run("document.getElementById('free-busy-switch').getAttribute('aria-checked')");
    await tab.call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await tab.run("document.getElementById('free-busy-switch').click()");
    await wait(1500);
    const failed = await tab.run("({now:document.getElementById('free-busy-switch').getAttribute('aria-checked'),text:document.body.innerText})");
    await tab.call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    say(failed.now === was && /can't be reached|not saved|couldn't/i.test(failed.text) && !/\bSaved\b/.test(failed.text), "without a connection the switch goes back and says why", failed.text.slice(-160));

    await visit("/settings/appearance");
    await tab.run("document.querySelector('#theme [role=radio][aria-label=Dark]').click()");
    await wait(3500);
    await visit("/settings/appearance");
    say(await tab.run("document.documentElement.classList.contains('dark')||document.documentElement.dataset.theme==='dark'"), "the dark theme is kept");
    await post("/api/settings/preferences", "PATCH", { theme: "light" });

    await visit("/settings/devices");
    await tab.run("[...document.querySelectorAll('#test button')].find(b=>/Test camera/.test(b.innerText)).click()");
    await tab.until("a picture", "document.querySelector('#test video')?.videoWidth>0", 15).then(() => say(true, "the camera preview shows a picture"), (error) => say(false, "the camera preview shows a picture", error.message));
    await tab.until("sound", "/microphone works/.test(document.querySelector('#test').innerText)", 10).then(() => say(true, "the microphone level moves"), () => say(false, "the microphone level moves"));
    const tracks = await tab.run("(()=>{window.__t=document.querySelector('#test video').srcObject.getTracks();[...document.querySelectorAll('#test button')].find(b=>/Stop the test/.test(b.innerText)).click();return window.__t.length})()");
    await wait(500);
    say(tracks > 0 && (await tab.run("window.__t.every(t=>t.readyState==='ended')")), "stopping the test lets go of the camera");
    say(tab.errors.length === 0, "no page errors", tab.errors.join(" | "));
  } else {
    const width = Number(mode);
    const source = readFileSync(new URL("../../src/lib/settings/catalog.ts", import.meta.url), "utf8");
    const admin = org ? org.role !== "member" : true;
    const names = [...source.matchAll(/\{ id: "([a-z]+)", name: "[^"]+", description:/g)].map((m) => m[1]).filter((name) => admin || !["policies", "activity"].includes(name));
    const work = ["", ...names].filter((_, index) => index % parts === part - 1);
    const look = async (label) => {
      const tab = await open(label, width);
      for (let name; (name = work.shift()) !== undefined; ) {
        tab.errors.length = 0;
        try {
          await tab.go(`${origin}/settings${name && `/${name}`}`);
          await ready(tab);
          await wait(800);
          await tab.run(`window.axe||(()=>{${axe}})()`).catch(() => undefined);
          const report = await tab.run(`(async()=>{const a=await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']});const seen=e=>e.getClientRects().length>0;const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return{at:location.pathname,h1:[...document.querySelectorAll('h1')].filter(seen).length,over:document.documentElement.scrollWidth-innerWidth,twice:[...new Set(ids.filter((id,i)=>ids.indexOf(id)!==i))],small:innerWidth<500?[...document.querySelectorAll('main button,main [role=combobox]')].filter(e=>seen(e)&&e.getAttribute('role')!=='switch'&&(e.closest('label')??e).getBoundingClientRect().height<40).map(e=>(e.innerText||e.getAttribute('aria-label')||e.tagName).slice(0,30)):[],axe:a.violations.map(v=>({...v,nodes:v.nodes.filter(n=>!(v.id==='label-content-name-mismatch'&&document.querySelector(n.target[0])?.closest('header')))})).filter(v=>v.nodes.length).map(v=>v.id+' ×'+v.nodes.length+' '+v.nodes[0].target.join(' ')+' '+v.nodes[0].html.slice(0,140))}})()`);
          const bad = [...(report.at !== `/settings${name && `/${name}`}` ? [`ended at ${report.at}`] : []), ...(report.h1 !== 1 ? [`${report.h1} h1`] : []), ...(report.over > 1 ? [`${report.over}px wider than the screen`] : []), ...report.twice.map((id) => `id twice: ${id}`), ...report.small.map((b) => `small target: ${b}`), ...report.axe, ...tab.errors.map((e) => `error ${e.slice(0, 200)}`)];
          const height = await tab.run("document.documentElement.scrollHeight");
          await tab.size(width, Math.min(Math.max(height, 800), 5000), width < 500);
          await wait(250);
          await tab.shot(path.join(folder, `${name || "overview"}-${width}-${theme}${textSize === "normal" ? "" : `-${textSize}`}${admin ? "" : "-member"}.png`));
          await tab.size(width, width < 500 ? 844 : 800, width < 500);
          problems += bad.length;
          console.log(`${bad.length ? "LOOK" : "ok  "}  ${name || "overview"}${bad.map((b) => `\n        ${b}`).join("")}`);
        } catch (error) {
          problems++;
          console.log(`FAIL  ${name}: ${error.message.slice(0, 300)}`);
        }
      }
    };
    await Promise.all([look("one"), look("two")]);
  }
} catch (error) {
  say(false, "the run finished", error.stack);
} finally {
  await browser.close();
  await wait(500);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  } catch {
    console.log(`NOTE  Chrome still holds ${profile}; delete it later.`);
  }
}
console.log(`\n${problems} to look at`);
process.exit(problems ? 1 : 0);
