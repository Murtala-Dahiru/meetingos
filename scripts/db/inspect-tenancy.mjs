/** Read-only report of tenancy enforcement objects in the live database. */
import { readFileSync } from "node:fs";
import pg from "pg";
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }));
const c = new pg.Client({ connectionString: env.DIRECT_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (s) => (await c.query(s)).rows;
console.log("policies:", (await q("select tablename, policyname from pg_policies where schemaname='public' order by 1,2")).map((r) => `${r.tablename}.${r.policyname}`).join(", "));
console.log("triggers:", (await q("select event_object_schema||'.'||event_object_table t, trigger_name from information_schema.triggers where trigger_name like '%guard%' or trigger_name like '%member%' or trigger_name like 'on_auth%' group by 1,2 order by 1")).map((r) => `${r.t}:${r.trigger_name}`).join(", "));
console.log("rls off:", (await q("select tablename from pg_tables where schemaname='public' and not rowsecurity")).map((r) => r.tablename));
console.log("grants to authenticated:", (await q("select table_name, string_agg(distinct privilege_type, ',') p from information_schema.role_column_grants where table_schema='public' and grantee='authenticated' group by 1 order by 1")).map((r) => `${r.table_name}(${r.p})`).join(", "));
console.log("anon grants:", (await q("select count(*)::int n from information_schema.role_table_grants where table_schema='public' and grantee='anon'"))[0].n);
console.log("orgs:", await q(`select o.personal, count(*)::int n, sum((select count(*) from "Membership" m where m."organizationId"=o.id))::int members from "Organization" o group by 1`));
await c.end();
