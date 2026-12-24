import { NextResponse } from "next/server";
import { createAdminSupabase, createServerSupabase } from "@/lib/server/supabase";
import { getSessionUser } from "@/lib/server/session";
import { writeAudit } from "@/lib/server/audit";
import { fail, limited } from "@/lib/server/auth-http";

/**
 * Demo Mode sign-in (development and preview deployments only).
 *
 * - Refuses every request unless DEMO_MODE_ENABLED=true. Keep it disabled on
 *   production.
 * - Signs in the single demo identity (demo@meetingos.dev) through Supabase
 *   Auth: the server generates a one-time magic-link token with the secret key
 *   and redeems it immediately. No password exists for the demo identity.
 * - Seeds labeled sample data (development mailbox, calendar, people) for that
 *   identity only. It cannot reach any other account.
 */

const DEMO_EMAIL = "demo@meetingos.dev";

export async function POST(request: Request) {
  const blocked = limited(request, "demo-sign-in", 10);
  if (blocked) return blocked;

  if (process.env.DEMO_MODE_ENABLED !== "true") {
    return fail("demo-disabled", "Demo Mode is currently disabled on this deployment.", 403);
  }

  try {
    const admin = createAdminSupabase();
    let link = await admin.auth.admin.generateLink({ type: "magiclink", email: DEMO_EMAIL });
    if (link.error) {
      // First use: create the confirmed demo identity, then retry.
      const created = await admin.auth.admin.createUser({
        email: DEMO_EMAIL,
        email_confirm: true,
        user_metadata: { name: "Demo User", demo: true },
      });
      if (created.error) throw created.error;
      link = await admin.auth.admin.generateLink({ type: "magiclink", email: DEMO_EMAIL });
      if (link.error) throw link.error;
    }

    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.verifyOtp({
      token_hash: link.data.properties.hashed_token,
      type: "magiclink",
    });
    if (error) throw error;

    const user = await getSessionUser();
    if (!user) throw new Error("demo session not established");

    const { connectDevAccount } = await import("@/lib/server/inbox/accounts");
    await connectDevAccount(user.id).catch(() => undefined);
    const { connectDevCalendarAccount } = await import("@/lib/server/calendar/connections");
    await connectDevCalendarAccount(user.id).catch(() => undefined);
    const { seedDemoPeople } = await import("@/lib/server/people/demo");
    await seedDemoPeople(user).catch((error) => console.error("[demo-sign-in] sample people", error));

    await writeAudit({ userId: user.id, action: "auth.demo-sign-in", metadata: { mode: "demo" } });
    return NextResponse.json({ ok: true, demo: true });
  } catch (error) {
    console.error("[demo-sign-in]", error instanceof Error ? error.message : error);
    return fail("demo-error", "Demo Mode could not start. Try again in a moment.", 500);
  }
}
