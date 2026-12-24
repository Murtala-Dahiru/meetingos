import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";

export const root = new URL("../../", import.meta.url);
/** The session pooler's address from .env, or the server VERIFY_DATABASE_URL names (CI has no .env). */
export const directUrl = () => new URL(process.env.VERIFY_DATABASE_URL || /^DIRECT_URL="?([^"\r\n]+)/m.exec(readFileSync(new URL(".env", root), "utf8"))[1]);
const isLocal = (url) => /^(localhost|127\.0\.0\.1)$/.test(new URL(url).hostname);

export async function connect(url) {
  const client = new pg.Client({ connectionString: url.toString(), ssl: isLocal(url) ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  return client;
}

export const migrationNames = () => readdirSync(new URL("prisma/migrations/", root)).filter((entry) => /^\d/.test(entry)).sort();
export const migrationSql = (name) => readFileSync(new URL(`prisma/migrations/${name}/migration.sql`, root), "utf8");

/**
 * A database of its own beside the real one, with stand-ins for the parts of
 * Supabase the migrations refer to. `drop()` removes it again.
 */
export async function temporaryDatabase() {
  const name = `mo_verify_${randomBytes(4).toString("hex")}`;
  const base = directUrl();
  const url = new URL(base);
  url.pathname = `/${name}`;
  const admin = await connect(base);
  // Supabase has these roles; an ordinary Postgres doesn't.
  if (isLocal(base)) for (const role of ["anon", "authenticated", "service_role"]) await admin.query(`CREATE ROLE ${role} NOLOGIN`).catch((error) => { if (error.code !== "42710") throw error; });
  await admin.query(`CREATE DATABASE "${name}"`);
  let db;
  const drop = async () => {
    await db?.end().catch(() => undefined);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).then(() => true, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const { rows } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    await admin.end();
    return rows.length === 0;
  };
  try {
    db = await connect(url);
    const { rows } = await db.query("SELECT current_database() AS name");
    if (rows[0].name !== name) throw new Error(`Connected to ${rows[0].name} instead of the new database. Nothing was changed.`);
    await db.query(`
      CREATE SCHEMA auth; CREATE SCHEMA extensions;
      CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
      CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE, not_after timestamptz);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT (nullif(current_setting('request.jwt.claims', true), '')::json->>'sub')::uuid
      $$;
      GRANT USAGE ON SCHEMA auth, extensions, public TO anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
      SET search_path = public, extensions;`);
  } catch (error) {
    await drop();
    throw error;
  }
  return { name, url, db, drop };
}
