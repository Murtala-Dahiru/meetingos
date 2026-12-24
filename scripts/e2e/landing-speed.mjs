/**
 * How fast the start page is for a new visitor, five cold loads each:
 *   node scripts/e2e/landing-speed.mjs http://localhost:3012
 * Phone: 1.6 Mbit/s, 150 ms, CPU 4x slower (what Lighthouse calls mobile). Local server, so no distance to it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openBrowser, wait } from "./browser.mjs";
const origin = process.argv[2] ?? "http://localhost:3012";
const profile = mkdtempSync(path.join(tmpdir(), "speed-"));
const browser = await openBrowser({ exe: "C:/Program Files/Google/Chrome/Application/chrome.exe", profile, port: 9367 });
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
try {
  for (const [name, options, net, cpu] of [["desktop", { width: 1440, height: 900 }, null, 1], ["phone", { width: 390, height: 844, mobile: true }, { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 94_000 }, 4]]) {
    const runs = [];
    for (let i = 0; i < 5; i++) {
      const tab = await browser.person(name, { origin, ...options });
      await tab.call("Network.setCacheDisabled", { cacheDisabled: true });
      if (net) await tab.call("Network.emulateNetworkConditions", net);
      await tab.call("Emulation.setCPUThrottlingRate", { rate: cpu });
      await tab.call("Page.addScriptToEvaluateOnNewDocument", { source: "window.__v={lcp:0,cls:0,long:0};new PerformanceObserver(l=>{for(const e of l.getEntries())__v.lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true});new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)__v.cls+=e.value}).observe({type:'layout-shift',buffered:true});new PerformanceObserver(l=>{for(const e of l.getEntries())__v.long+=Math.max(0,e.duration-50)}).observe({type:'longtask',buffered:true})" });
      await tab.go(origin);
      await tab.until("the page", "document.readyState==='complete'&&__v.lcp>0", 60);
      await wait(1000);
      runs.push(await tab.run("(()=>{const n=performance.getEntriesByType('navigation')[0],r=performance.getEntriesByType('resource');const kb=f=>Math.round(r.filter(f).reduce((s,e)=>s+e.transferSize,0)/1024);return{fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??0,lcp:__v.lcp,cls:__v.cls,blocking:__v.long,ttfb:n.responseStart,js:kb(e=>/\\.js/.test(e.name)),img:kb(e=>/image/.test(e.name)),all:kb(()=>true)+Math.round(n.transferSize/1024)}})()"));
      await tab.close();
    }
    const m = (key) => middle(runs.map((r) => r[key]));
    console.log(`${name}: first paint ${m("fcp").toFixed(0)} ms, largest ${m("lcp").toFixed(0)} ms, shift ${m("cls").toFixed(3)}, blocked ${m("blocking").toFixed(0)} ms, first byte ${m("ttfb").toFixed(0)} ms, scripts ${m("js")} KB, pictures ${m("img")} KB, all ${m("all")} KB`);
  }
} finally {
  await browser.close();
  execFileSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0`]);
  await wait(1000);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { console.log(`NOTE  delete ${profile} later`); }
}
