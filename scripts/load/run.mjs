/**
 * How much one server takes, and where it bends:
 *
 *   VERIFY_DATABASE_URL=... node scripts/load/run.mjs http://localhost:3017 <people.json> [steps=1,5,10,25,50,100] [seconds=8]
 *
 * Needs scripts/load/prepare.mjs first, and a production build of the app on
 * this computer that uses its database. Everybody asks again as soon as they
 * have an answer, so 50 at once stands for far more people who also read. The
 * load, the app and Postgres share this computer: the numbers compare changes
 * and find limits. They don't say what a server in a data centre does.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import { connect, directUrl } from "../db/lib.mjs";

const [origin, file, steps = "1,5,10,25,50,100", seconds = "8"] = process.argv.slice(2);
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin ?? "") || !file) throw new Error("Only against a server on this computer.");
const people = JSON.parse(readFileSync(file, "utf8"));
const url = directUrl();
url.pathname = "/mos_load";
const db = await connect(url);
const agent = new http.Agent({ keepAlive: true, maxSockets: 1000 });

const ask = (path, person, body) =>
  new Promise((resolve) => {
    const start = performance.now();
    const text = body && JSON.stringify(body);
    const request = http.request(origin + path, { agent, method: body ? "POST" : "GET", headers: { ...(person ? { cookie: person.cookie } : {}), ...(text ? { "content-type": "application/json", origin, "content-length": Buffer.byteLength(text) } : {}) } }, (response) => {
      response.resume();
      response.on("end", () => resolve({ status: response.statusCode, ms: performance.now() - start }));
    });
    request.setTimeout(30_000, () => request.destroy());
    request.on("error", () => resolve({ status: 0, ms: performance.now() - start }));
    request.end(text);
  });

/** [share, name, request] */
const day = new Date().toISOString().slice(0, 10);
const later = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const mix = [
  [18, "chat list", () => "/api/communicate/conversations"],
  [22, "messages", (n) => `/api/communicate/conversations/c${n}-1/messages`],
  [4, "send message", (n) => [`/api/communicate/conversations/c${n}-2/messages`, () => ({ clientId: randomUUID(), body: "On my way" })]],
  [14, "home data", () => "/api/home"],
  [12, "notifications", () => "/api/notifications"],
  [10, "calendar week", () => `/api/calendar/range?from=${day}T00:00:00.000Z&to=${later}T00:00:00.000Z&start=${day}&end=${later}`],
  [8, "people", () => "/api/people"],
  [6, "home page", () => "/home"],
  [6, "meetings page", () => "/meetings"],
  [4, "start page", () => "/", true],
  [2, "health", () => "/api/health", true],
];
const total = mix.reduce((sum, [share]) => sum + share, 0);
const pick = () => {
  let at = Math.random() * total;
  return mix.find(([share]) => (at -= share) < 0) ?? mix[0];
};
const at = (sorted, q) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]) : 0);

// Each kind once, so that a wrong address shows before it counts as load.
for (const [, name, make, visitor] of mix) {
  const target = make(1);
  const [path, body] = Array.isArray(target) ? target : [target];
  const first = await ask(path, visitor ? null : people[0], body?.());
  const second = await ask(path, visitor ? null : people[0], body?.());
  console.log(`${name.padEnd(14)} ${second.status}  first ${Math.round(first.ms)} ms, then ${Math.round(second.ms)} ms`);
}

const everything = {};
console.log("\nat once  requests/s   p50   p95   p99 ms   failed  limited  queries/request  connections");
for (const level of steps.split(",").map(Number)) {
  const results = [];
  const calls = async () => Number((await db.query("SELECT coalesce(sum(calls), 0) AS n FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = 'mos_load')").catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n);
  const callsBefore = await calls();
  const end = performance.now() + Number(seconds) * 1000;
  let connections = 0;
  const watch = setInterval(() => void db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = 'mos_load' AND state <> 'idle'").then(({ rows }) => (connections = Math.max(connections, rows[0].n - 1))), 500);
  await Promise.all(Array.from({ length: level }, async (_, worker) => {
    while (performance.now() < end) {
      const [, name, make, visitor] = pick();
      const n = worker % people.length;
      const target = make(n + 1);
      const [path, body] = Array.isArray(target) ? target : [target];
      const result = await ask(path, visitor ? null : people[n], body?.());
      results.push(result);
      (everything[name] ??= []).push(result);
    }
  }));
  clearInterval(watch);
  const took = Number(seconds);
  const good = results.filter((r) => r.status >= 200 && r.status < 400).map((r) => r.ms).sort((a, b) => a - b);
  const limited = results.filter((r) => r.status === 429).length;
  const failed = results.length - good.length - limited;
  const queries = ((await calls()) - callsBefore) / results.length;
  console.log(`${String(level).padStart(7)}  ${(good.length / took).toFixed(1).padStart(10)}  ${String(at(good, 0.5)).padStart(4)}  ${String(at(good, 0.95)).padStart(4)}  ${String(at(good, 0.99)).padStart(4)}      ${String(failed).padStart(5)}  ${String(limited).padStart(7)}  ${queries.toFixed(1).padStart(15)}  ${String(connections).padStart(11)}`);
}
console.log("\nby kind, all steps together");
for (const [name, results] of Object.entries(everything)) {
  const good = results.filter((r) => r.status >= 200 && r.status < 400).map((r) => r.ms).sort((a, b) => a - b);
  const other = [...new Set(results.map((r) => r.status).filter((s) => s < 200 || s >= 400))].join(" ");
  console.log(`${name.padEnd(14)} ${String(results.length).padStart(6)}  p50 ${String(at(good, 0.5)).padStart(5)}  p95 ${String(at(good, 0.95)).padStart(5)}  ${other ? `also answered ${other}` : ""}`);
}
await db.end();
agent.destroy();
