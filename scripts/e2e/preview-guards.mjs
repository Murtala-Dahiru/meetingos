/** Adds the checks and triggers of the migrations to a preview schema: node scripts/e2e/preview-guards.mjs preview_<name> */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
const schema = process.argv[2] ?? "";
if (!/^preview_[a-z0-9_]+$/.test(schema)) throw new Error("Name a preview_* schema.");
const url = new URL(readFileSync(new URL("../../.env", import.meta.url), "utf8").match(/^DIRECT_URL="?([^"\r\n]+)/m)[1]);
url.searchParams.set("schema", schema);
/** Repeating is harmless: what is there already stays. */
function apply(input) {
  try {
    execSync("npx prisma db execute --stdin --schema prisma/schema.prisma", { input, stdio: ["pipe", "ignore", "pipe"], env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() } });
  } catch (error) {
    if (!/already exists/.test(String(error.stderr))) throw error;
  }
}
for (const name of ["20261223120000_communicate", "20261224150000_unified_identity", "20261224210000_settings"]) {
  const sql = readFileSync(new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url), "utf8");
  apply(sql.slice(sql.indexOf("-- GUARDS START"), sql.indexOf("-- GUARDS END")));
}

// The tenancy guards name `public` and `app`; here their functions live in the preview schema itself.
const tenancy = readFileSync(new URL("../../prisma/migrations/20261222010100_tenant_guards_rls/migration.sql", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const part = (from, to) => tenancy.slice(tenancy.indexOf(from), tenancy.indexOf(to));
const moved = (part("CREATE OR REPLACE FUNCTION app.assert_org_member", "-- B. Tenant guards") + part("-- B. Tenant guards", "-- Only the read helpers"))
  .replaceAll("public.", `"${schema}".`)
  .replaceAll(/\bapp\./g, `"${schema}".`)
  .replaceAll("CREATE TRIGGER", "CREATE OR REPLACE TRIGGER");
const roles = `ALTER TABLE "${schema}"."Membership" DROP CONSTRAINT IF EXISTS "Membership_role_check", ADD CONSTRAINT "Membership_role_check" CHECK (role IN ('owner', 'admin', 'member'));`;
apply(`${moved}\n${roles}`);
