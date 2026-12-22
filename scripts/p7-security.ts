/**
 * Phase 7 security suite — verifies the Home aggregation and mutation
 * surfaces enforce authentication, per-user data isolation, and canonical
 * permission checks.
 *
 * Checks:
 *  1. Unauthenticated requests are rejected (401) on every new endpoint.
 *  2. Alex's snapshot contains none of demo's commitments/notifications
 *     (and vice versa) — no cross-tenant leakage through the aggregator.
 *  3. Alex cannot complete/snooze demo's action or follow-up via the
 *     priorities PATCH (404 — the record is not theirs).
 *  4. Alex cannot approve demo's pending decision (403/404).
 *  5. Alex cannot mark demo's notifications read.
 *  6. Demo's data is unchanged after all attack attempts.
 *
 * Usage: npx tsx scripts/p7-security.ts
 */
import { prisma } from "../src/lib/server/db";

const BASE = "http://localhost:3000";
let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string): void {
  const mark = ok ? "PASS" : "FAIL";
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${mark}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function login(email: string): Promise<string> {
  const response = await fetch(`${BASE}/api/auth/sign-in`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "preview2026" }),
  });
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  return cookie;
}

async function main() {
  const demoCookie = await login("demo@meetingos.dev");
  const alexCookie = await login("alex@meetingos.dev");
  check("both users can sign in", Boolean(demoCookie && alexCookie));

  // 1. Unauthenticated access is rejected everywhere.
  for (const [method, path] of [
    ["GET", "/api/home/today"],
    ["GET", "/api/notifications"],
    ["PATCH", "/api/notifications"],
  ] as const) {
    const response = await fetch(`${BASE}${path}`, { method });
    check(`unauthenticated ${method} ${path} → 401`, response.status === 401, `got ${response.status}`);
  }

  // Demo's own snapshot + notifications.
  const demoToday = await (await fetch(`${BASE}/api/home/today`, { headers: { cookie: demoCookie } })).json();
  const demoNotifications = await (await fetch(`${BASE}/api/notifications`, { headers: { cookie: demoCookie } })).json();
  check("demo snapshot loads", demoToday.ok === true);
  check("demo notifications load", demoNotifications.ok === true);

  // 2. Alex's snapshot leaks nothing of demo's.
  const alexToday = await (await fetch(`${BASE}/api/home/today`, { headers: { cookie: alexCookie } })).json();
  const alexNotifications = await (await fetch(`${BASE}/api/notifications`, { headers: { cookie: alexCookie } })).json();
  check("alex snapshot loads", alexToday.ok === true);
  const demoTitles = new Set<string>(demoToday.snapshot.priorities.map((p: { title: string }) => p.title));
  const alexTitles = new Set<string>(alexToday.snapshot.priorities.map((p: { title: string }) => p.title));
  const leaked = [...demoTitles].filter((title) => alexTitles.has(title));
  check("no shared priority titles across users", leaked.length === 0, leaked.join(", ") || "none");
  const alexNextMeeting = alexToday.snapshot.nextMeeting?.title ?? null;
  check(
    "alex next meeting is not demo's checkpoint",
    alexNextMeeting !== "Northwind Account Review — migration checkpoint",
    alexNextMeeting ?? "none",
  );
  check(
    "alex notifications do not include demo's",
    !alexNotifications.items.some((n: { title: string }) =>
      ["Decision awaiting your approval", "Renewal contract action is overdue"].includes(n.title)),
  );

  // Demo's targets for cross-user attack attempts.
  const demoAction = demoToday.snapshot.priorities.find((p: { sourceType: string }) => p.sourceType === "meeting-action");
  const demoFollowUp = demoToday.snapshot.priorities.find((p: { sourceType: string }) => p.sourceType === "follow-up");
  const demoApproval = demoToday.snapshot.priorities.find((p: { sourceType: string }) => p.sourceType === "approval");
  check("demo has action/follow-up/approval targets", Boolean(demoAction && demoFollowUp && demoApproval));

  const attempts: [string, string, object][] = [];
  if (demoAction) attempts.push(["complete demo's action", demoAction.key, { action: "complete" }]);
  if (demoFollowUp) attempts.push(["snooze demo's follow-up", demoFollowUp.key, { action: "snooze" }]);
  if (demoApproval) attempts.push(["approve demo's decision", demoApproval.key, { action: "approve" }]);
  for (const [label, key, body] of attempts) {
    const response = await fetch(`${BASE}/api/home/priorities/${encodeURIComponent(key)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: alexCookie },
      body: JSON.stringify(body),
    });
    const blocked = response.status === 403 || response.status === 404;
    check(`alex cannot ${label} (${response.status})`, blocked);
  }

  // 5. Alex cannot mark demo's notifications read.
  const demoUnread = demoNotifications.items.find((n: { readAt: string | null }) => !n.readAt);
  if (demoUnread) {
    const response = await fetch(`${BASE}/api/notifications`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: alexCookie },
      body: JSON.stringify({ ids: [demoUnread.id] }),
    });
    const data = await response.json();
    const after = await (await fetch(`${BASE}/api/notifications`, { headers: { cookie: demoCookie } })).json();
    const stillUnread = after.items.find((n: { id: string }) => n.id === demoUnread.id);
    check(
      "alex cannot mark demo's notifications read",
      data.updated === 0 && stillUnread && !stillUnread.readAt,
    );
  }

  // 6. Demo's data survived the attack attempts.
  const demoTodayAfter = await (await fetch(`${BASE}/api/home/today`, { headers: { cookie: demoCookie } })).json();
  const beforeCounts = JSON.stringify(demoToday.snapshot.priorityCounts);
  const afterCounts = JSON.stringify(demoTodayAfter.snapshot.priorityCounts);
  check("demo priorities unchanged after attack attempts", beforeCounts === afterCounts, `${beforeCounts} → ${afterCounts}`);

  // 7. Private records: nothing in demo's snapshot may reference Alex's
  //    private strategy meeting (titles can coincide — the seeded inbox
  //    thread shares one — so the check is on meeting identity).
  const strategy = await prisma.meetingRecord.findFirst({
    where: { title: { contains: "Private strategy" } },
    select: { id: true, title: true },
  });
  const demoSnapshotText = JSON.stringify(demoToday.snapshot);
  check(
    "demo snapshot never references Alex's private meeting",
    !strategy || !demoSnapshotText.includes(strategy.id),
    strategy ? `meeting ${strategy.id} absent` : "strategy meeting not found",
  );
  const meridianItems = demoToday.snapshot.attention.filter((a: { title: string }) =>
    a.title.includes("Meridian pilot"));
  check(
    "demo's Meridian item is their own inbox thread, not Alex's decision",
    meridianItems.every((item: { kind: string }) => item.kind === "message"),
    meridianItems.map((i: { kind: string }) => i.kind).join(",") || "none",
  );

  console.log(`\n${failed === 0 ? "ALL CHECKS PASS" : "FAILURES PRESENT"} — ${passed} passed, ${failed} failed`);
  await prisma.$disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
