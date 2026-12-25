/**
 * Lets Supabase call the three background routes of the deployed app every
 * minute (pg_cron and pg_net), so that reminders, queued mail and unanswered
 * calls don't wait for somebody to have MeetingOS open.
 *
 *   node scripts/db/schedule-jobs.mjs https://<the site>            say what would change
 *   node scripts/db/schedule-jobs.mjs https://<the site> --apply    do it (again, to change address or secret)
 *   node scripts/db/schedule-jobs.mjs --status                      the last answers
 *   node scripts/db/schedule-jobs.mjs --remove                      stop
 *
 * Needs CRON_SECRET in .env, with the same value as on Vercel. The secret is
 * kept in Supabase's vault, not in the job.
 */
import { readFileSync } from "node:fs";
import { connect, directUrl, root } from "./lib.mjs";

const JOBS = ["inbox", "calendar", "communicate"];
const SECRET = "meetingos_cron_secret";
const [first, flag] = process.argv.slice(2);
const mode = first?.startsWith("--") ? first : (flag ?? "--show");
if (!["--show", "--apply", "--status", "--remove"].includes(mode)) throw new Error(`Unknown: ${mode}`);

let site, secret;
if (mode === "--show" || mode === "--apply") {
  if (!/^https:\/\/[a-z0-9.-]+$/.test(first ?? "")) throw new Error("Name the https address of the site, without a path.");
  site = first;
  secret = /^CRON_SECRET="?([^"\r\n#\s]+)/m.exec(readFileSync(new URL(".env", root), "utf8"))?.[1];
  if (!secret || secret.length < 24) throw new Error("Put CRON_SECRET (24 characters or more) into .env, the same as on Vercel.");
  // Before anything is changed: do the site and this file have the same secret?
  const answer = await fetch(`${site}/api/communicate/cron`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(60_000) });
  if (answer.status === 404) throw new Error("The site has no CRON_SECRET. Set it on Vercel and deploy again.");
  if (answer.status === 401) throw new Error("The site has another CRON_SECRET than .env.");
  console.log(`${site} accepts the secret and answered ${answer.status}.`);
}

const db = await connect(directUrl());
try {
  const { rows } = await db.query("SELECT to_regnamespace('cron') IS NOT NULL AS cron");
  if (mode === "--show") {
    console.log(`Would ${rows[0].cron ? "use" : "switch on"} pg_cron and pg_net, keep the secret in the vault, and call every minute:\n${JOBS.map((job) => `  ${site}/api/${job}/cron`).join("\n")}\nAdd --apply to do it.`);
  } else if (mode === "--apply") {
    await db.query("BEGIN");
    await db.query("CREATE EXTENSION IF NOT EXISTS pg_cron");
    await db.query("CREATE EXTENSION IF NOT EXISTS pg_net");
    const kept = await db.query("SELECT id FROM vault.secrets WHERE name = $1", [SECRET]);
    if (kept.rows[0]) await db.query("SELECT vault.update_secret($1, $2)", [kept.rows[0].id, secret]);
    else await db.query("SELECT vault.create_secret($1, $2, 'Sent to the cron routes of MeetingOS')", [secret, SECRET]);
    for (const job of JOBS) {
      // The site was checked above, so nothing in it can end the quotes.
      await db.query("SELECT cron.schedule($1, '* * * * *', $2)", [`meetingos-${job}`, `SELECT net.http_get(url := '${site}/api/${job}/cron', headers := jsonb_build_object('Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = '${SECRET}')), timeout_milliseconds := 60000)`]);
    }
    await db.query("COMMIT");
    console.log("Scheduled. Look with --status in two minutes.");
  } else if (!rows[0].cron) {
    console.log("Nothing is scheduled.");
  } else if (mode === "--remove") {
    const { rowCount } = await db.query("SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = ANY($1)", [JOBS.map((job) => `meetingos-${job}`)]);
    await db.query("DELETE FROM vault.secrets WHERE name = $1", [SECRET]);
    console.log(`${rowCount} jobs stopped.`);
  } else {
    console.table((await db.query("SELECT jobname, schedule, active FROM cron.job WHERE jobname LIKE 'meetingos-%'")).rows);
    console.table((await db.query("SELECT status_code, timed_out, error_msg, created FROM net._http_response ORDER BY created DESC LIMIT 9")).rows);
  }
} catch (error) {
  await db.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await db.end();
}
