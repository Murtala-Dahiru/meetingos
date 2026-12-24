/**
 * How long a person waits for each page when the database is next to the server,
 * which is how it should run. On the database of prepare.mjs, three loads each:
 *   VERIFY_DATABASE_URL=... node scripts/load/pages.mjs http://localhost:3017 <people.json>
 * "Ready" is when the placeholders are gone; the largest paint and the layout
 * shift are what the browser reports itself.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { connect, directUrl } from "../db/lib.mjs";
import { openBrowser } from "../e2e/browser.mjs";

const [origin, file] = process.argv.slice(2);
if (!/^http:\/\/localhost:30(?!00)\d\d$/.test(origin ?? "")) throw new Error("Only a local test server.");
const url = directUrl();
url.pathname = "/mos_load";
const db = await connect(url);
const person = JSON.parse(readFileSync(file, "utf8"))[0];
const meeting = (await db.query(`SELECT id FROM "MeetingRecord" WHERE "userId" = $1 LIMIT 1`, [person.id])).rows[0].id;
await db.end();
const browser = await openBrowser({ exe: "C:/Program Files/Google/Chrome/Application/chrome.exe", profile: mkdtempSync(path.join(tmpdir(), "pages-")), port: 9398 });
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
try {
  const tab = await browser.person("one", { origin, width: 1440, height: 900 });
  const cookies = person.cookie.split(/;\s*/).filter(Boolean).map((pair) => ({ name: pair.slice(0, pair.indexOf("=")), value: pair.slice(pair.indexOf("=") + 1), url: origin, httpOnly: true }));
  await tab.call("Network.setCookies", { cookies });
  console.log("page           ready ms  largest paint ms  layout shift  scripts KB (first visit)");
  for (const [name, at] of Object.entries({ home: "/home", inbox: "/inbox", communicate: "/communicate", calendar: "/calendar", meetings: "/meetings", meeting: `/meetings/${meeting}`, people: "/people", settings: "/settings" })) {
    const runs = [];
    await tab.call("Network.clearBrowserCache", {});
    for (let i = 0; i < 3; i++) {
      await tab.go(origin + at);
      runs.push(JSON.parse(await tab.run(`new Promise((done)=>{let paint=0,shift=0;
        new PerformanceObserver((l)=>{for(const e of l.getEntries())paint=e.startTime}).observe({type:'largest-contentful-paint',buffered:true});
        new PerformanceObserver((l)=>{for(const e of l.getEntries())if(!e.hadRecentInput)shift+=e.value}).observe({type:'layout-shift',buffered:true});
        const seen=()=>document.querySelector('h1,h2')&&![...document.querySelectorAll('.animate-pulse')].some((e)=>e.getClientRects().length);
        let ready=0;const timer=setInterval(()=>{const now=performance.now();if(!seen())ready=0;else ready||=now;if((ready&&now-ready>600)||now>15000){clearInterval(timer);
        done(JSON.stringify({at:location.pathname,ready:Math.round(ready),paint:Math.round(paint),shift,kb:Math.round(performance.getEntriesByType('resource').filter((r)=>r.name.endsWith('.js')).reduce((s,r)=>s+r.encodedBodySize,0)/1024)}))}},20)})`)));
    }
    const wrong = runs[0].at.startsWith(at) ? "" : `  ended at ${runs[0].at}`;
    console.log(name.padEnd(13), String(middle(runs.map((r) => r.ready))).padStart(9), String(middle(runs.map((r) => r.paint))).padStart(17), middle(runs.map((r) => r.shift)).toFixed(3).padStart(13), String(runs[0].kb).padStart(12), wrong);
  }
} finally {
  await browser.close?.();
}
process.exit(0);
