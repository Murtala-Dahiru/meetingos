/** Creates (or deletes with --delete <email>) a confirmed throwaway auth user. No emails are sent. */
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
if (process.argv[2] === "--delete") {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const u = data.users.find((x) => x.email === process.argv[3]);
  if (u) await admin.auth.admin.deleteUser(u.id);
  console.log(u ? "deleted" : "not found");
} else {
  const out = process.argv[2];
  const email = `mo-browser-${randomBytes(3).toString("hex")}@meetingos-test.invalid`;
  const password = "Tt9" + randomBytes(10).toString("hex");
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: "Browser Tester" } });
  if (error) throw error;
  writeFileSync(out, JSON.stringify({ email, password }));
  console.log("created", email);
}
