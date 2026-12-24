/**
 * The three setup screens, clicked through in Chrome on a phone and a desktop, with the WCAG rules on each:
 *   node scripts/e2e/setup-screens.mjs http://localhost:3012 <folder for pictures>
 * Only against a preview server. Its two accounts are made with the admin key (no email is sent) and deleted at the end.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { openBrowser, wait } from "./browser.mjs";

const [origin = "http://localhost:3012", folder = "."] = process.argv.slice(2);
if (!/^http:\/\/localhost:30(?!00)\d\d$/.test(origin)) throw new Error("Only a local preview server, never port 3000 (live data).");
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const axe = readFileSync(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const profile = mkdtempSync(path.join(tmpdir(), "setup-"));
const browser = await openBrowser({ exe: "C:/Program Files/Google/Chrome/Application/chrome.exe", profile, port: 9368 });
const users = [];
let failures = 0;
const check = (name, ok, detail) => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${JSON.stringify(detail)}`}`); if (!ok) failures++; };

async function walk(name, options) {
  const tag = randomBytes(3).toString("hex");
  const { data, error } = await admin.auth.admin.generateLink({ type: "signup", email: `mo-setup-${tag}@meetingos-test.invalid`, password: `Aa1${randomBytes(9).toString("hex")}`, options: { data: { name: "Ada Okafor", onboarding: { status: "pending", step: "profile" } } } });
  if (error) throw error;
  users.push(data.user.id);
  const tab = await browser.person(name, { origin, ...options });
  const look = async (step, title) => {
    await tab.says(title);
    await wait(700);
    await tab.shot(path.join(folder, `setup-${step}-${name}.png`));
    await tab.run(`window.axe||(()=>{${axe}})()`).catch(() => undefined);
    const seen = await tab.run(`(async()=>({over:document.documentElement.scrollWidth-innerWidth,focus:document.activeElement?.tagName,axe:(await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']})).violations.filter(v=>v.id!=='label-content-name-mismatch').map(v=>v.id+' '+v.nodes[0].html.slice(0,140))}))()`);
    check(`${name}: “${title}” fits and has no WCAG finding`, seen.over <= 1 && !seen.axe.length, seen);
  };
  await tab.go(`${origin}/auth/callback?token_hash=${data.properties.hashed_token}&type=signup&next=%2Fonboarding`);
  await look(1, "How should people see you?");
  await tab.type("#setup-title", "Founder");
  await tab.press("Continue");
  await look(2, "Where do you work?");
  await tab.reload();
  await tab.says("Where do you work?");
  check(`${name}: a reload stays on step two`, true);
  await tab.until("the choices", `Object.keys(document.querySelectorAll('input[name=workspace]')[0]??{}).some(k=>k.startsWith('__reactProps'))`);
  await tab.run(`[...document.querySelectorAll('label')].find(l=>l.textContent.includes('Create an organization')).click()`);
  await tab.type("#setup-organization", `Setup Studio ${tag}`);
  await tab.shot(path.join(folder, `setup-2b-${name}.png`));
  await tab.press("Continue");
  await look(3, "Working hours");
  await tab.press("Open MeetingOS");
  await tab.until("Home", "location.pathname==='/home' && /Ada/.test(document.body.innerText)");
  check(`${name}: the last step opens Home`, true);
  check(`${name}: no page error`, !tab.errors.length, tab.errors.map((e) => e.slice(0, 200)));
  await tab.close();
}
try {
  const runs = await Promise.allSettled([walk("desktop", { width: 1280, height: 800 }), walk("phone", { width: 390, height: 844, mobile: true })]);
  for (const run of runs) if (run.status === "rejected") check("the walk finished", false, String(run.reason?.stack ?? run.reason));
} finally {
  await Promise.all(users.map((id) => admin.auth.admin.deleteUser(id)));
  await browser.close();
  execFileSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0`]);
  await wait(1000);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { console.log(`NOTE  delete ${profile} later`); }
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
