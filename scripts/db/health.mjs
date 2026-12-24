/**
 * Read-only health report of the configured database: migrations, access
 * rules, tables, constraints, connections and storage. Prints no row contents
 * and no secrets.
 *
 *   node scripts/db/health.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";

const root = new URL("../../", import.meta.url);
const env = Object.fromEntries(readFileSync(new URL(".env", root), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }));
const c = new pg.Client({ connectionString: env.DIRECT_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
await c.query("SET default_transaction_read_only = on");
const q = async (s) => (await c.query(s)).rows;
const show = (title, value) => console.log(`\n## ${title}\n${typeof value === "string" ? value : value.map((r) => Object.values(r).map((v) => (typeof v === "object" && v !== null ? JSON.stringify(v) : v)).join(" | ")).join("\n") || "(none)"}`);

show("server", await q("select version(), current_user, current_setting('max_connections') max, pg_size_pretty(pg_database_size(current_database())) size"));
const applied = await q(`select migration_name, finished_at, rolled_back_at from public."_prisma_migrations" order by started_at`);
const files = readdirSync(new URL("prisma/migrations/", root)).filter((f) => /^\d/.test(f));
show("migrations applied", applied.map((r) => ({ n: r.migration_name, at: r.finished_at?.toISOString() ?? "UNFINISHED", rb: r.rolled_back_at ? "ROLLED BACK" : "" })));
show("migrations in the repository but not applied", files.filter((f) => !applied.some((a) => a.migration_name === f && a.finished_at && !a.rolled_back_at)).join("\n") || "(none)");
show("schemas", await q("select n.nspname, count(k.oid) filter (where k.relkind='r')::int tables, pg_size_pretty(coalesce(sum(pg_total_relation_size(k.oid)) filter (where k.relkind='r'),0)) size from pg_namespace n left join pg_class k on k.relnamespace=n.oid where n.nspname !~ '^pg_' and n.nspname<>'information_schema' group by 1 order by 1"));
show("tables without RLS (public)", await q("select tablename from pg_tables where schemaname='public' and not rowsecurity"));
show("policies", await q("select schemaname, tablename, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname in ('public','storage','realtime') order by 1,2"));
show("grants to API roles", await q("select grantee, table_name, string_agg(distinct privilege_type, ',') from information_schema.role_column_grants where table_schema='public' and grantee in ('anon','authenticated','PUBLIC') group by 1,2 order by 1,2"));
show("functions API roles may execute (public, app)", await q("select n.nspname||'.'||p.proname fn, r.rolname, p.prosecdef definer from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join pg_roles r where n.nspname in ('public','app') and r.rolname in ('anon','authenticated') and has_function_privilege(r.oid,p.oid,'execute') and has_schema_privilege(r.oid,n.oid,'usage') order by 1,2"));
show("security definer functions and search_path", await q("select n.nspname||'.'||p.proname, p.proconfig::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app') and p.prosecdef order by 1"));
show("default privileges", await q("select pg_get_userbyid(defaclrole) r, coalesce(n.nspname,'*') s, defaclobjtype t, defaclacl::text from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace where coalesce(n.nspname,'public')='public'"));
show("constraints not validated", await q("select conrelid::regclass::text, conname from pg_constraint where not convalidated and connamespace='public'::regnamespace"));
show("invalid indexes", await q("select indexrelid::regclass::text from pg_index where not indisvalid"));
show("foreign keys without a supporting index", await q(`select con.conrelid::regclass::text t, con.conname, (select reltuples::int from pg_class where oid=con.conrelid) rows from pg_constraint con where con.contype='f' and con.connamespace='public'::regnamespace and not exists (select 1 from pg_index i where i.indrelid=con.conrelid and (i.indkey::int2[])[0:cardinality(con.conkey)-1] @> con.conkey) order by 1`));
const tables = await q("select tablename from pg_tables where schemaname='public' order by 1");
const counts = await q(tables.map((t) => `select '${t.tablename}' t, count(*)::int n from public."${t.tablename}"`).join(" union all "));
show("rows", counts.filter((r) => r.n).map((r) => `${r.t} ${r.n}`).join(", "));
show("auth", await q("select (select count(*) from auth.users)::int users, (select count(*) from auth.users where email_confirmed_at is null)::int unconfirmed, (select count(*) from auth.sessions)::int sessions, (select count(*) from auth.users u where not exists (select 1 from public.\"User\" p where p.id=u.id::text))::int no_profile, (select count(*) from public.\"User\" p where not exists (select 1 from auth.users u where u.id::text=p.id))::int profile_without_auth"));
show("storage buckets", await q("select b.id, b.public, b.file_size_limit, b.allowed_mime_types, (select count(*)::int from storage.objects o where o.bucket_id=b.id) n from storage.buckets b"));
show("realtime publications", await q("select pubname, schemaname, tablename from pg_publication_tables order by 1,2,3"));
show("connections", await q("select coalesce(application_name,'') app, usename, state, count(*)::int, max(now()-state_change)::text idle from pg_stat_activity where datname=current_database() group by 1,2,3 order by 4 desc"));
show("scheduled jobs extension", await q("select extname, extversion from pg_extension order by 1"));
await c.end();
