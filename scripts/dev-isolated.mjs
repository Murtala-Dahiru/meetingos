/**
 * Runs `next dev` against a separate Postgres schema, so signed-in screens can
 * be developed and checked without touching application data in `public`.
 *
 *   node scripts/dev-isolated.mjs <schema> <port>     start the server
 *   node scripts/dev-isolated.mjs <schema> <port> start   serve the production build in .next-<port>p
 *   node scripts/dev-isolated.mjs <schema> --push     create or update the schema
 *   node scripts/dev-isolated.mjs <schema> --drop     drop it
 *
 * Only schemas named preview_* are accepted. Sign-in still uses Supabase Auth.
 */
import { execSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";

const [schema, mode, run] = process.argv.slice(2);
if (!/^preview_[a-z0-9_]+$/.test(schema ?? "") || !mode) {
  console.error("Usage: node scripts/dev-isolated.mjs preview_<name> <port>|--push|--drop");
  process.exit(1);
}
const env = Object.fromEntries(
  readFileSync(new URL("../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]),
);
const inSchema = (url) => {
  const u = new URL(url);
  u.searchParams.set("schema", schema);
  return u.toString();
};
// All previews and test runs together share 15 connections, and a built app opens this many twice.
const connections = /^[1-9]$/.test(process.env.PREVIEW_CONNECTIONS ?? "") ? process.env.PREVIEW_CONNECTIONS : "5";
// Test files never land in the buckets of the real app.
const childEnv = { CHAT_FILES_BUCKET: "chat-files-preview", MEETING_FILES_BUCKET: "meeting-files-preview", ...process.env, DATABASE_URL: inSchema(env.DIRECT_URL + (env.DIRECT_URL.includes("?") ? "&" : "?") + `connection_limit=${connections}&pool_timeout=30`), DIRECT_URL: inSchema(env.DIRECT_URL) };

if (mode === "--push") {
  const db = new pg.Client({ connectionString: env.DIRECT_URL, ssl: { rejectUnauthorized: false } });
  await db.connect();
  const { rows } = await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema = $1 LIMIT 1", [schema]);
  if (rows.length === 0) {
    // All at once: `db push` sends thousands of statements one by one, and a lost connection leaves half a schema.
    const sql = execSync("npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script", { encoding: "utf8", maxBuffer: 1e8 });
    await db.query(`BEGIN; CREATE SCHEMA IF NOT EXISTS "${schema}"; SET LOCAL search_path = "${schema}"; ${sql}; COMMIT`);
    await db.end();
  } else {
    await db.end();
    execSync("npx prisma db push --skip-generate", { stdio: "inherit", env: childEnv });
  }
} else if (mode === "--drop") {
  execSync("npx prisma db execute --stdin --schema prisma/schema.prisma", {
    input: `DROP SCHEMA IF EXISTS "${schema}" CASCADE;`,
    stdio: ["pipe", "inherit", "inherit"],
    env: childEnv,
  });
} else {
  const built = run === "start";
  const child = spawn("npx", ["next", built ? "start" : "dev", "-p", mode], {
    stdio: "inherit",
    shell: true,
    env: { ...childEnv, APP_URL: `http://localhost:${mode}`, NEXT_DIST_DIR: `.next-${mode}${built ? "p" : ""}` },
  });
  child.on("exit", (code) => process.exit(code ?? 0));
}
