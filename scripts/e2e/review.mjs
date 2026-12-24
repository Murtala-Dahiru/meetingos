/**
 * Looks at every screen: a picture, the WCAG 2.2 A/AA rules, sideways
 * scrolling, broken pictures and page errors.
 *
 *   node scripts/e2e/review.mjs http://localhost:3012 <public|app> <width>[,<width>] <folder> [only]
 *
 * Left out: the experimental "label in name" rule, for the reason given in
 * docs/DESIGN-SYSTEM.md (avatar initials, "Ctrl K", an event's date).
 *
 * `app` signs in to the demo account, so run it only against a preview schema.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openBrowser, wait } from "./browser.mjs";

const [origin, part, widths, folder, only] = process.argv.slice(2);
if (!/^http:\/\/localhost:30(?!00)\d\d$/.test(origin ?? "")) throw new Error("Only a local preview server, never port 3000 (live data).");
mkdirSync(folder, { recursive: true });
const heights = { 390: 844, 820: 1180, 1280: 800, 1440: 900, 1920: 1080 };
const axe = readFileSync(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const profile = mkdtempSync(path.join(tmpdir(), "review-"));
const browser = await openBrowser({ exe: "C:/Program Files/Google/Chrome/Application/chrome.exe", profile, port: 9361 + (part === "app" ? 1 : 0) });
let problems = 0;
try {
  const setup = await browser.person("setup", { origin });
  let cookies = [], found = {};
  if (part === "app") {
    await setup.go(`${origin}/sign-in`);
    await setup.until("the page", "document.readyState==='complete'");
    const answer = await setup.run("fetch('/api/auth/demo-sign-in',{method:'POST'}).then(async r=>r.status+' '+(await r.text()).slice(0,200))");
    if (!answer.startsWith("200")) throw new Error(`Demo sign-in: ${answer}`);
    // The organization of the sample day (sample-day.mjs), when there is one.
    await setup.run("fetch('/api/orgs').then(r=>r.json()).then(({data})=>{const o=data.memberships.find(m=>!m.personal);return o&&fetch('/api/orgs/active',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({organizationId:o.organizationId??o.id})}).then(r=>r.status)})");
    cookies = (await setup.call("Network.getCookies", { urls: [origin] })).cookies;
    found = await setup.run(`Promise.all(['/api/calendar/range?start='+new Date(Date.now()-864e5).toISOString()+'&end='+new Date(Date.now()+864e5).toISOString(),'/api/people','/api/calendar/booking-profile'].map(u=>fetch(u).then(r=>r.json()).catch(()=>null))).then(([m,p,b])=>{const id=(v)=>{if(Array.isArray(v))return v.find(x=>x&&x.id)?.id;if(v&&typeof v==='object')for(const i of Object.values(v)){const h=id(i);if(h)return h}};const rec=(v)=>{if(v&&typeof v==='object'){if(v.meetingRecordId&&/Meridian/.test(v.title??''))return v.meetingRecordId;for(const i of Object.values(v)){const h=rec(i);if(h)return h}}};return{meeting:rec(m),person:id(p),slug:b?.slug}})`);
    console.log("found", JSON.stringify(found));
  }
  const pages = part === "public"
    ? { landing: "/", "sign-in": "/sign-in", "sign-up": "/sign-up", forgot: "/forgot-password", verify: "/verify-email", privacy: "/privacy", terms: "/terms", cookies: "/cookies", support: "/support", "invite-gone": "/invite/none", "meet-gone": "/meet/none", "not-found": "/nothing-here" }
    : { home: "/home", inbox: "/inbox", communicate: "/communicate", calendar: "/calendar", scheduling: "/calendar/scheduling", meetings: "/meetings", meeting: found.meeting && `/meetings/${found.meeting}`, memory: "/memory", people: "/people", person: found.person && `/people/${found.person}`, settings: "/settings", profile: "/settings/profile", security: "/settings/security", notifications: "/settings/notifications", members: "/settings/members", organization: "/settings/organization", integrations: "/settings/integrations", onboarding: "/onboarding", booking: found.slug && `/book/${found.slug}` };
  const work = Object.entries(pages).filter(([name, url]) => url && (!only || only.split(",").includes(name))).flatMap(([name, url]) => widths.split(",").map((w) => ({ name, url, width: Number(w) })));
  const look = async (label) => {
    const tab = await browser.person(label, { origin });
    if (cookies.length) await tab.call("Network.setCookies", { cookies: cookies.map(({ name, value }) => ({ name, value, url: origin, httpOnly: true })) });
    for (let job; (job = work.shift()); ) {
      const { name, url, width } = job;
      tab.errors.length = 0;
      try {
        await tab.size(width, heights[width] ?? 900, width < 500);
        await tab.go(origin + url);
        await tab.until("the page", `location.pathname!=='blank'&&document.readyState==='complete'&&document.body.innerText.length>40`, 40);
        await tab.until("content", `![...document.querySelectorAll('[aria-busy=true],.animate-pulse')].some(e=>e.getClientRects().length)`, 15).catch(async () => console.log(`NOTE  ${name} ${width}: still loading after 15 s: ${await tab.run("[...document.querySelectorAll('[aria-busy=true],.animate-pulse')].find(e=>e.getClientRects().length)?.outerHTML.slice(0,200)")}`));
        // Pictures load on the way down, so scroll through once.
        await tab.run(`(async()=>{const h=document.documentElement.scrollHeight;for(let y=0;y<h;y+=700){scrollTo(0,y);await new Promise(r=>setTimeout(r,60))}scrollTo(0,0)})()`);
        await wait(700);
        await tab.run(`window.axe||(()=>{${axe}})()`).catch(() => undefined);
        const report = await tab.run(`(async()=>{const a=await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']});return{at:location.pathname,h1:[...document.querySelectorAll('h1')].filter(e=>e.getClientRects().length).length,over:document.documentElement.scrollWidth-innerWidth,broken:(await Promise.all([...document.images].map(async i=>{if(i.naturalWidth)return null;i.loading='eager';const t=Date.now();while(!i.naturalWidth&&!i.complete&&Date.now()-t<8000)await new Promise(r=>setTimeout(r,100));return i.naturalWidth?null:(i.currentSrc||i.src)}))).filter(Boolean),axe:a.violations.filter(v=>v.id!=='label-content-name-mismatch').map(v=>v.id+' ×'+v.nodes.length+' '+v.nodes[0].target.join(' ')+' '+v.nodes[0].html.slice(0,110))}})()`);
        const bad = [...(report.at !== url ? [`ended at ${report.at}`] : []), ...(report.h1 !== 1 ? [`${report.h1} h1`] : []), ...(report.over > 1 ? [`${report.over}px wider than the screen`] : []), ...report.broken.map((b) => `broken picture ${b}`), ...report.axe, ...tab.errors.map((e) => `error ${e.slice(0, 160)}`)];
        const full = part === "public" ? await tab.run("document.documentElement.scrollHeight") : 0;
        if (full) await tab.size(width, Math.min(full, 9000), width < 500), await wait(300);
        await tab.shot(path.join(folder, `${name}-${width}.png`));
        problems += bad.length;
        console.log(`${bad.length ? "LOOK" : "ok  "}  ${name} ${width}${bad.map((b) => `\n        ${b}`).join("")}`);
      } catch (error) {
        problems++;
        console.log(`FAIL  ${name} ${width}: ${error.message.slice(0, 300)}`);
      }
    }
  };
  await Promise.all([look("one"), look("two")]);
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
console.log(`\n${problems} to look at`);
