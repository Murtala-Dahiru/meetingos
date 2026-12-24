/**
 * Fails when a package that runs in production has a known high or critical
 * vulnerability. Listed below are those looked at and accepted, with the
 * reason; one that is fixed has to leave the list.
 *
 *   node scripts/check-audit.mjs
 */
import { spawnSync } from "node:child_process";

const ACCEPTED = {
  prisma: "The command line tool. It runs on a developer's computer and during a release, never in the server.",
  "@prisma/config": "Only used by the command line tool, to read our own configuration.",
  "deepmerge-ts": "Only used by @prisma/config, on our own configuration. The fix needs Prisma 8.",
};

const { stdout } = spawnSync("npm audit --json", { shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
let report;
try {
  report = JSON.parse(stdout);
} catch {
  console.error("npm audit gave no answer.");
  process.exit(1);
}
if (!report.vulnerabilities) {
  console.error("npm audit gave no answer:", report.message ?? report.error?.summary ?? "unknown");
  process.exit(1);
}
const serious = Object.values(report.vulnerabilities).filter((item) => ["high", "critical"].includes(item.severity));
const open = serious.filter((item) => !ACCEPTED[item.name]);
const gone = Object.keys(ACCEPTED).filter((name) => !report.vulnerabilities[name]);
for (const item of serious) console.log(`${ACCEPTED[item.name] ? "accepted" : "OPEN    "}  ${item.severity}  ${item.name}`);
if (gone.length > 0) console.log(`Fixed since, take off the list: ${gone.join(", ")}`);
console.log(`${report.metadata.vulnerabilities.total} known in all, ${open.length} serious and not accepted`);
process.exit(open.length > 0 ? 1 : 0);
