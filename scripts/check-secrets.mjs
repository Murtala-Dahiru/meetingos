/**
 * Looks for secrets in every file git would publish. Names the file and the
 * kind, never the value. With an .env beside it, its real values count too.
 *
 *   node scripts/check-secrets.mjs
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const KINDS = [
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{10,}/],
  ["signed token", /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Google key", /AIza[0-9A-Za-z_-]{35}/],
  ["GitHub token", /gh[pousr]_[A-Za-z0-9]{36}/],
  ["AI provider key", /sk-[A-Za-z0-9_-]{32,}/],
  ["Resend key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/],
  ["Slack token", /xox[abpr]-[A-Za-z0-9-]{10,}/],
  ["database address with a password", /postgres(?:ql)?:\/\/[^\s:@/"'`<$[]+:[^\s@"'`<$[]{8,}@(?!127\.0\.0\.1|localhost)/],
];
const own = existsSync(".env")
  ? readFileSync(".env", "utf8").split(/\r?\n/).flatMap((line) => {
      const [, name, raw] = /^([A-Z0-9_]+)=(.*)$/.exec(line) ?? [];
      if (!name || /PUBLIC|BUDGET|DEMO|APP_URL/.test(name)) return [];
      const value = raw.replace(/^"|"$/g, "");
      if (!/^\w+:\/\//.test(value)) return /SECRET|KEY|TOKEN|PASSWORD/.test(name) && value.length >= 12 ? [[name, value]] : [];
      try {
        const { password } = new URL(value);
        return password ? [[`${name} password`, password], [`${name} password`, decodeURIComponent(password)]] : [];
      } catch {
        return [];
      }
    })
  : [];

const files = execSync("git ls-files --cached --others --exclude-standard", { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter((file) => file && existsSync(file));
let found = 0;
for (const file of files) {
  if (/(^|\/)\.env(\.|$)/.test(file) && !file.endsWith(".env.example")) found += 1, console.log(`FOUND  settings file  ${file}`);
  const text = readFileSync(file, "latin1");
  for (const [kind, pattern] of KINDS) if (pattern.test(text)) found += 1, console.log(`FOUND  ${kind}  ${file}`);
  for (const [name, value] of own) if (text.includes(value)) found += 1, console.log(`FOUND  the value of ${name}  ${file}`);
}
console.log(`${files.length} files, ${found} findings`);
process.exit(found > 0 ? 1 : 0);
