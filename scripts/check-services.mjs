/**
 * Asks a running MeetingOS which outside services accept its settings.
 *
 *   node scripts/check-services.mjs https://<the site>
 *
 * Needs CRON_SECRET in .env (or the environment), the same as on the site.
 * Names of settings are shown, never their values.
 */
import { readFileSync } from "node:fs";

const site = process.argv[2]?.replace(/\/$/, "");
if (!/^https?:\/\/[a-z0-9.:-]+$/i.test(site ?? "")) throw new Error("Name the address of the site, without a path.");
let file = "";
try {
  file = readFileSync(new URL("../.env", import.meta.url), "utf8");
} catch {
  // The environment may have it.
}
const secret = process.env.CRON_SECRET ?? /^CRON_SECRET="?([^"\r\n#\s]+)/m.exec(file)?.[1];
if (!secret) throw new Error("Put CRON_SECRET into .env, the same as on the site.");
// Only the site itself may get the secret.
const response = await fetch(`${site}/api/health/services`, { headers: { authorization: `Bearer ${secret}` }, redirect: "error", signal: AbortSignal.timeout(60_000) });
if (response.status === 404) throw new Error("The site has no CRON_SECRET, or runs an older version. Set it on Vercel and deploy again.");
if (response.status === 401) throw new Error("The site has another CRON_SECRET than .env.");
const { services } = await response.json();
const MARK = { accepted: "WORKS  ", set: "SET    ", failing: "FAILS  ", missing: "MISSING" };
for (const item of services) {
  console.log(`${MARK[item.state]} ${item.service}`);
  if (item.missing) console.log(`          set: ${item.missing.join(", ")}`);
  if (item.detail) console.log(`          ${item.detail}`);
  for (const address of item.addresses ?? []) console.log(`          register: ${address}`);
}
process.exitCode = services.some((item) => item.state === "failing") ? 1 : 0;
