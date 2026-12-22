/**
 * Phase 7 dev probe — run the Today snapshot for the demo user and print a
 * compact summary so the aggregation can be verified without the UI.
 * Usage: npx tsx scripts/p7-probe.ts
 */
import { prisma } from "../src/lib/server/db";
import { getTodaySnapshot } from "../src/lib/server/home/today";

async function main() {
  const demo = await prisma.user.findUniqueOrThrow({ where: { email: "demo@meetingos.dev" } });
  const started = Date.now();
  const snapshot = await getTodaySnapshot({ id: demo.id, email: demo.email, name: demo.name });
  const elapsed = Date.now() - started;

  console.log(`⏱  snapshot in ${elapsed}ms · tz ${snapshot.timeZone} · ${snapshot.dateLabel}`);
  console.log(`workspace: ${snapshot.workspace.organizationName}`);
  console.log(`\nNEXT MEETING: ${snapshot.nextMeeting ? `${snapshot.nextMeeting.title} @ ${snapshot.nextMeeting.timeLabel} (live=${snapshot.nextMeeting.isLive}, startsIn=${snapshot.nextMeeting.startsInMinutes}min, prep=${JSON.stringify(snapshot.nextMeeting.prep)}, participants=${snapshot.nextMeeting.participantCount})` : "none"}`);
  console.log(`\nMY DAY (${snapshot.day.items.length} items):`);
  for (const item of snapshot.day.items) {
    console.log(`  ${item.timeLabel.padEnd(8)} ${item.title}${item.isLive ? " [LIVE]" : ""}${item.isPast ? " [past]" : ""}${item.prepLabel ? ` · prep: ${item.prepLabel}` : ""}`);
  }
  for (const w of snapshot.day.freeWindows) console.log(`  FREE ${w.label}`);
  console.log(`  upcoming: ${snapshot.day.upcoming.map((u) => u.title).join(" | ") || "—"}`);
  console.log(`  invitations: ${snapshot.day.pendingInvitations.length} · conflicts: ${snapshot.day.conflicts.length}`);
  console.log(`\nPRIORITIES (counts ${JSON.stringify(snapshot.priorityCounts)}):`);
  for (const p of snapshot.priorities.slice(0, 10)) {
    console.log(`  [${p.category}] ${p.title} · due=${p.dueAt ?? "—"} · src=${p.sourceLabel} · key=${p.key}`);
  }
  console.log(`\nATTENTION (${snapshot.attention.length}):`);
  for (const a of snapshot.attention) {
    console.log(`  [${a.kind}] ${a.title} → ${a.actionLabel} · ${a.sourceLabel}`);
  }
  console.log(`\nINBOX: ${JSON.stringify(snapshot.inbox)}`);
  console.log(`NOTIFICATIONS: ${snapshot.notifications.unreadCount} unread / ${snapshot.notifications.items.length} recent`);
  console.log(`BRIEFING FACTS: ${JSON.stringify(snapshot.briefingFacts)}`);
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
