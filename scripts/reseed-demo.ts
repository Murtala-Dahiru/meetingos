/**
 * One-command recovery for the MeetingOS sandbox environment.
 *
 * The platform can reset gitignored runtime state between sessions (db/,
 * .data/, .env extras). This script restores a working demo state:
 *   1. ensures required env keys exist in .env,
 *   2. applies all migrations,
 *   3. recreates the demo user if missing,
 *   4. connects the development mailbox (re-materializes fixtures + .data).
 *
 * Run: npx tsx scripts/reseed-demo.ts
 */
import { execSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { randomBytes } from "node:crypto";

async function ensureEnv(): Promise<void> {
  let env = await fs.readFile(".env", "utf8");
  const additions: string[] = [];
  if (!env.includes("APP_ENCRYPTION_KEY=")) {
    additions.push(`APP_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}`);
  }
  if (!env.includes("INBOX_AI_DAILY_BUDGET=")) {
    additions.push("INBOX_AI_DAILY_BUDGET=200");
  }
  if (additions.length > 0) {
    env = `${env.trimEnd()}\n${additions.join("\n")}\n`;
    await fs.writeFile(".env", env);
    console.log("env: restored", additions.map((line) => line.split("=")[0]).join(", "));
  } else {
    console.log("env: ok");
  }
}

async function main(): Promise<void> {
  await ensureEnv();

  execSync("npx prisma migrate deploy", { stdio: "inherit" });

  const { prisma } = await import("../src/lib/server/db");
  const { hashPassword } = await import("../src/lib/server/crypto");
  const { connectDevAccount } = await import("../src/lib/server/inbox/accounts");

  const email = "demo@meetingos.dev";
  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email,
        name: "Demo User",
        passwordHash: hashPassword("preview2026"),
        memberships: { create: { role: "owner", organization: { create: { name: "Personal Workspace" } } } },
      },
    });
    console.log("user: created demo@meetingos.dev (password: preview2026)");
  } else {
    console.log("user: demo@meetingos.dev exists");
  }

  const existingAccount = await prisma.connectedAccount.findFirst({
    where: { userId: user.id, provider: "dev" },
  });
  if (existingAccount) {
    console.log("account: development mailbox already connected — running an incremental sync");
  }

  const result = await connectDevAccount(user.id);
  if (!result.ok) {
    console.error("account: connect failed —", result.message);
    process.exit(1);
  }
  console.log(
    `account: development mailbox connected (${result.sync.upserted} conversations synced, sample data labeled Dev)`,
  );

  await ensureDemoWorkspaceData(user.id, user.email);

  await prisma.$disconnect();
  console.log("done — the inbox is ready at /inbox");
}

/**
 * Phase 6 demo sample data: a believable client engagement with history —
 * completed meeting (decisions, actions, notes, question), upcoming follow-up
 * in the same series (Passport continuity), a team meeting, plus a meeting
 * hosted by a second user where the demo user is a participant (shared
 * memory + access-rule demos). Idempotent: skipped when any meeting exists.
 */
async function ensureDemoWorkspaceData(demoUserId: string, demoEmail: string): Promise<void> {
  const { prisma } = await import("../src/lib/server/db");

  const existingMeetings = await prisma.meetingRecord.count({ where: { userId: demoUserId } });
  if (existingMeetings > 0) {
    // Demo's own meetings exist — still ensure the Alex fixtures below (they
    // are independently idempotent) so security tests always have material.
    await ensureAlexFixtures(demoUserId, daysAgoNow);
    await ensurePhase7Fixtures(demoUserId);
    await ensurePhase8Fixtures(demoUserId, demoEmail);
    console.log("workspace: demo meetings already present — Alex + Phase 7 fixtures ensured");
    return;
  }

  const daysAgo = daysAgoNow;
  const inDays = (n: number, hour = 14) => daysAgo(-n, hour);

  // ── Series: the Northwind account (recurring client reviews) ────────────
  const series = await prisma.meetingSeries.create({
    data: {
      title: "Northwind Account Review",
      purpose: "Recurring review of the Northwind engagement: rollout progress, budget, and open risks.",
      ownerId: demoUserId,
      recurrence: "Biweekly on Thursdays",
    },
  });

  // ── Completed occurrence: the renewal review, 4 days ago ────────────────
  const review = await prisma.meetingRecord.create({
    data: {
      userId: demoUserId,
      title: "Northwind Renewal Review — Q4",
      purpose: "Review rollout progress, approve the renewal discount structure, and assign migration follow-ups.",
      status: "completed",
      meetingKind: "client",
      source: "calendar",
      origin: "scheduled",
      seriesId: series.id,
      occurrenceIndex: 3,
      scheduledStartUtc: daysAgo(4, 15),
      agendaJson: JSON.stringify([
        "Rollout progress since last review",
        "Renewal discount structure",
        "Migration risks and owners",
        "Next steps",
      ]),
    },
  });
  const reviewRoom = await prisma.meetingRoom.create({
    data: { meetingRecordId: review.id, providerRoomId: `m_${review.id}`, status: "ended", endedAt: daysAgo(4, 16) },
  });
  await prisma.meetingWorkspace.create({ data: { meetingRecordId: review.id, defaultMode: "conversation" } });

  await prisma.meetingParticipant.createMany({
    data: [
      { meetingRoomId: reviewRoom.id, userId: demoUserId, name: "Demo User", role: "host", joinedAt: daysAgo(4, 15), leftAt: daysAgo(4, 16) },
      { meetingRoomId: reviewRoom.id, guestKey: "g_nw_client", name: "Sarah Chen (Northwind)", role: "guest", joinedAt: daysAgo(4, 15), leftAt: daysAgo(4, 16) },
      { meetingRoomId: reviewRoom.id, guestKey: "g_nw_ops", name: "David Park (Northwind)", role: "guest", joinedAt: daysAgo(4, 15), leftAt: daysAgo(4, 16) },
    ],
  });

  const agendaReview = await prisma.meetingAgendaItem.create({
    data: { meetingRecordId: review.id, position: 0, title: "Rollout progress since last review", status: "done", notes: "2 of 3 sites live; site C blocked on data migration." },
  });
  const agendaPricing = await prisma.meetingAgendaItem.create({
    data: { meetingRecordId: review.id, position: 1, title: "Renewal discount structure", status: "done", notes: "Agreed to explore volume tiering." },
  });

  const decisionDiscount = await prisma.meetingDecision.create({
    data: {
      meetingRecordId: review.id,
      title: "Approve 12% renewal discount for a 24-month term",
      description: "Northwind requested a deeper discount for a longer commitment. Agreed at 12% contingent on the 24-month term.",
      proposedByName: "Demo User",
      ownerName: "Demo User",
      ownerId: demoUserId,
      agendaItemId: agendaPricing.id,
      rationale: "Preserves margin while locking the account through the migration.",
      status: "approved",
      decidedAt: daysAgo(4, 15, ),
      outcome: "Approved with 24-month term condition.",
    },
  });
  await prisma.meetingDecision.create({
    data: {
      meetingRecordId: review.id,
      title: "Defer the premium support tier decision to January",
      description: "Northwind wants to see migration stability first.",
      proposedByName: "Sarah Chen (Northwind)",
      status: "deferred",
      rationale: "Revisit once site C migration completes.",
    },
  });
  await prisma.meetingDecision.create({
    data: {
      meetingRecordId: review.id,
      title: "Internal: hold list price for other Q4 renewals",
      description: "Do not extend the 12% structure to other accounts without CFO sign-off.",
      proposedByName: "Demo User",
      status: "approved",
      visibility: "internal",
      decidedAt: daysAgo(4, 15),
    },
  });

  await prisma.meetingAction.createMany({
    data: [
      {
        meetingRecordId: review.id,
        title: "Send updated renewal contract with 24-month term",
        description: "Redline the term sheet and route through legal.",
        ownerId: demoUserId,
        ownerName: "Demo User",
        creatorName: "Demo User",
        status: "assigned",
        dueAt: daysAgo(1, 17),
        priority: "high",
      },
      {
        meetingRecordId: review.id,
        title: "Schedule site C data migration window",
        description: "Coordinate with Northwind ops; target the first weekend of next month.",
        ownerName: "David Park (Northwind)",
        creatorName: "Demo User",
        status: "assigned",
        dueAt: inDays(6, 17),
        priority: "normal",
      },
      {
        meetingRecordId: review.id,
        title: "Prepare migration risk summary for the next review",
        ownerId: demoUserId,
        ownerName: "Demo User",
        creatorName: "Demo User",
        status: "proposed",
        priority: "low",
      },
    ],
  });

  const sharedNotes = await prisma.meetingNoteDoc.create({
    data: { meetingRecordId: review.id, visibility: "shared", category: "meeting" },
  });
  let pos = 0;
  for (const block of [
    { type: "heading", text: "Northwind Renewal Review — shared notes" },
    { type: "bullet", text: "Sites A and B live since October 12; adoption at 78% of seats." },
    { type: "bullet", text: "Site C blocked on the legacy data migration — Northwind ops owns the extract." },
    { type: "bullet", text: "Budget: rollout tracking 4% under plan; contingency unused so far." },
    { type: "bullet", text: "Sarah asked about the premium support tier; deferred to January." },
    { type: "paragraph", text: "Next review: bring the migration risk summary and the signed term sheet." },
  ]) {
    await prisma.meetingNoteBlock.create({
      data: { docId: sharedNotes.id, position: pos++, type: block.type, text: block.text, updatedByName: "Demo User" },
    });
  }

  await prisma.meetingDocument.create({
    data: {
      meetingRecordId: review.id,
      kind: "link",
      name: "Northwind rollout dashboard",
      url: "https://example.com/northwind-rollout",
      agendaItemId: agendaReview.id,
      uploaderName: "Demo User",
      uploadedById: demoUserId,
    },
  });
  await prisma.meetingQuestion.create({
    data: { meetingRecordId: review.id, text: "Will the site C migration slip past the renewal date?", authorName: "Sarah Chen (Northwind)", status: "open" },
  });
  await prisma.meetingOutcome.create({
    data: { meetingRecordId: review.id, summary: "Rollout on track except site C migration. Renewal discount approved at 12% for 24 months. Contract redline and migration window assigned." },
  });

  // ── Upcoming occurrence: tomorrow ────────────────────────────────────────
  const upcoming = await prisma.meetingRecord.create({
    data: {
      userId: demoUserId,
      title: "Northwind Account Review — migration checkpoint",
      purpose: "Check site C migration readiness and confirm the signed renewal contract.",
      status: "scheduled",
      meetingKind: "client",
      source: "calendar",
      origin: "scheduled",
      seriesId: series.id,
      occurrenceIndex: 4,
      scheduledStartUtc: inDays(1, 15),
      agendaJson: JSON.stringify(["Site C migration readiness", "Signed renewal contract", "Premium support tier (deferred)"]),
    },
  });
  await prisma.meetingWorkspace.create({ data: { meetingRecordId: upcoming.id, defaultMode: "collaboration" } });
  await prisma.meetingAgendaItem.createMany({
    data: [
      { meetingRecordId: upcoming.id, position: 0, title: "Site C migration readiness", status: "planned", priority: "high" },
      { meetingRecordId: upcoming.id, position: 1, title: "Signed renewal contract", status: "planned" },
      { meetingRecordId: upcoming.id, position: 2, title: "Premium support tier (deferred from last review)", status: "planned" },
    ],
  });

  // ── Team meeting last week (internal) ────────────────────────────────────
  const team = await prisma.meetingRecord.create({
    data: {
      userId: demoUserId,
      title: "Team weekly — planning",
      purpose: "Weekly team sync: priorities, blockers, and Q4 goals.",
      status: "completed",
      meetingKind: "team",
      source: "calendar",
      origin: "scheduled",
      scheduledStartUtc: daysAgo(8, 9),
    },
  });
  const teamRoom = await prisma.meetingRoom.create({
    data: { meetingRecordId: team.id, providerRoomId: `m_${team.id}`, status: "ended", endedAt: daysAgo(8, 10) },
  });
  await prisma.meetingWorkspace.create({ data: { meetingRecordId: team.id } });
  await prisma.meetingParticipant.create({
    data: { meetingRoomId: teamRoom.id, userId: demoUserId, name: "Demo User", role: "host", joinedAt: daysAgo(8, 9), leftAt: daysAgo(8, 10) },
  });
  await prisma.meetingDecision.create({
    data: {
      meetingRecordId: team.id,
      title: "Freeze feature work during the migration window",
      description: "No new releases during the first weekend of next month.",
      proposedByName: "Demo User",
      status: "approved",
      decidedAt: daysAgo(8, 9),
      outcome: "Approved.",
    },
  });
  await prisma.meetingAction.create({
    data: {
      meetingRecordId: team.id,
      title: "Publish the freeze calendar to the team channel",
      ownerId: demoUserId,
      ownerName: "Demo User",
      creatorName: "Demo User",
      status: "completed",
      completedAt: daysAgo(7, 11),
      completionNote: "Posted and pinned.",
    },
  });

  // ── Calendar events mirroring the meetings + one personal block ──────────
  await prisma.calendarEvent.createMany({
    data: [
      {
        orgId: (await prisma.membership.findFirst({ where: { userId: demoUserId } }))?.organizationId ?? "demo-org",
        ownerUserId: demoUserId,
        title: "Northwind Renewal Review — Q4",
        description: "Client review of rollout progress and renewal terms.",
        meetingKind: "client",
        startUtc: daysAgo(4, 15),
        endUtc: daysAgo(4, 16),
        timeZone: "UTC",
      },
      {
        orgId: (await prisma.membership.findFirst({ where: { userId: demoUserId } }))?.organizationId ?? "demo-org",
        ownerUserId: demoUserId,
        title: "Northwind Account Review — migration checkpoint",
        description: "Site C migration readiness and signed contract.",
        meetingKind: "client",
        startUtc: inDays(1, 15),
        endUtc: inDays(1, 16),
        timeZone: "UTC",
      },
      {
        orgId: (await prisma.membership.findFirst({ where: { userId: demoUserId } }))?.organizationId ?? "demo-org",
        ownerUserId: demoUserId,
        title: "Focus block — contract redline",
        description: "Northwind term sheet redline work.",
        meetingKind: "other",
        startUtc: inDays(2, 9),
        endUtc: inDays(2, 11),
        timeZone: "UTC",
      },
    ],
  });

  await ensureAlexFixtures(demoUserId, daysAgo);
  await ensurePhase7Fixtures(demoUserId);
  await ensurePhase8Fixtures(demoUserId, demoEmail);

  console.log("workspace: Phase 6 demo data seeded (3 meetings + partner sync + calendar events)");
}

/** Date helper at module scope (used by both flows above). */
function daysAgoNow(n: number, hour = 14): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
}

const hoursFromNow = (h: number): Date => new Date(Date.now() + h * 3_600_000);

/**
 * Phase 7 fixtures — make TODAY a realistic command-center day for the demo
 * user: a client checkpoint meeting later today (calendar-linked, with
 * invited participants), a prep block, commitments in every priority state,
 * a decision awaiting approval, notifications, and a pending invitation.
 * Idempotent: safe to run on every reseed.
 */
async function ensurePhase7Fixtures(demoUserId: string): Promise<void> {
  const { prisma } = await import("../src/lib/server/db");
  const demo = await prisma.user.findUnique({ where: { id: demoUserId } });
  if (!demo) return;

  // ── Move the migration checkpoint to later today, link event ↔ meeting ──
  const checkpoint = await prisma.meetingRecord.findFirst({
    where: { userId: demoUserId, title: { contains: "migration checkpoint" } },
  });
  if (checkpoint) {
    const start = hoursFromNow(2.5);
    const end = new Date(start.getTime() + 3_600_000);
    await prisma.meetingRecord.update({
      where: { id: checkpoint.id },
      data: { scheduledStartUtc: start, status: "scheduled" },
    });
    const event = await prisma.calendarEvent.findFirst({
      where: { ownerUserId: demoUserId, title: { contains: "migration checkpoint" } },
    });
    if (event) {
      await prisma.calendarEvent.update({
        where: { id: event.id },
        data: { startUtc: start, endUtc: end, meetingRecord: { connect: { id: checkpoint.id } } },
      });
      for (const guest of [
        { emailAddress: "sarah.chen@northwind.example", name: "Sarah Chen (Northwind)", rsvp: "accepted" },
        { emailAddress: "david.park@northwind.example", name: "David Park (Northwind)", rsvp: "accepted" },
        { emailAddress: demo.email, name: demo.name, rsvp: "accepted" },
      ]) {
        await prisma.eventParticipant.upsert({
          where: { eventId_emailAddress: { eventId: event.id, emailAddress: guest.emailAddress } },
          create: { ...guest, role: "required", eventId: event.id, rsvpSource: "meetingos" },
          update: { rsvp: guest.rsvp },
        });
      }
    }

    // Decision awaiting the demo user's approval on the checkpoint meeting.
    const approvalTitle = "Proceed with site C migration on the first weekend of December";
    const existingDecision = await prisma.meetingDecision.findFirst({
      where: { meetingRecordId: checkpoint.id, title: approvalTitle },
    });
    if (!existingDecision) {
      await prisma.meetingDecision.create({
        data: {
          meetingRecordId: checkpoint.id,
          title: approvalTitle,
          description: "Sarah proposed the first weekend of December for the site C cut-over; needs sign-off.",
          proposedByName: "Sarah Chen (Northwind)",
          status: "pending-approval",
          requiresApproval: true,
        },
      });
    }
  }

  // ── Prep block later today with a due reminder (delivers on Home load) ───
  const prepTitle = "Prep — Northwind checkpoint review";
  let prepEvent = await prisma.calendarEvent.findFirst({
    where: { ownerUserId: demoUserId, title: prepTitle },
  });
  if (!prepEvent) {
    const membership = await prisma.membership.findFirst({ where: { userId: demoUserId } });
    const start = hoursFromNow(1);
    prepEvent = await prisma.calendarEvent.create({
      data: {
        orgId: membership?.organizationId ?? "demo-org",
        ownerUserId: demoUserId,
        title: prepTitle,
        description: "Review the migration risk summary and the renewal term sheet before the checkpoint.",
        meetingKind: "other",
        startUtc: start,
        endUtc: new Date(start.getTime() + 45 * 60_000),
        timeZone: "UTC",
        source: "assistant",
      },
    });
    await prisma.eventReminder.create({
      data: {
        userId: demoUserId,
        eventId: prepEvent.id,
        kind: "minutes-before",
        minutesBefore: 45,
        dueAt: new Date(Date.now() - 60_000), // due now → delivers on next Home load
      },
    });
  }

  // ── Commitments across priority states (on existing meetings) ───────────
  const reviewMeeting = await prisma.meetingRecord.findFirst({
    where: { userId: demoUserId, title: { contains: "Renewal Review" } },
  });
  if (reviewMeeting) {
    const dueTodayTitle = "Confirm site C migration window with Northwind ops";
    const existing = await prisma.meetingAction.findFirst({
      where: { meetingRecordId: reviewMeeting.id, title: dueTodayTitle },
    });
    if (!existing) {
      await prisma.meetingAction.create({
        data: {
          meetingRecordId: reviewMeeting.id,
          title: dueTodayTitle,
          description: "Lock the December cut-over window before the checkpoint call.",
          ownerId: demoUserId,
          ownerName: "Demo User",
          creatorName: "Demo User",
          status: "accepted",
          dueAt: hoursFromNow(4),
          priority: "high",
        },
      });
    }
  }

  const teamMeeting = await prisma.meetingRecord.findFirst({
    where: { userId: demoUserId, title: { contains: "Team weekly" } },
  });
  if (teamMeeting) {
    const blockedTitle = "Publish the revised rollout runbook";
    const existing = await prisma.meetingAction.findFirst({
      where: { meetingRecordId: teamMeeting.id, title: blockedTitle },
    });
    if (!existing) {
      await prisma.meetingAction.create({
        data: {
          meetingRecordId: teamMeeting.id,
          title: blockedTitle,
          ownerId: demoUserId,
          ownerName: "Demo User",
          creatorName: "Demo User",
          status: "blocked",
          blockedReason: "Waiting on legal review of the migration liability clause.",
          priority: "normal",
        },
      });
    }
  }

  // ── Notifications (reminder delivery adds a third on Home load) ─────────
  const notificationSeeds = [
    {
      kind: "meeting",
      title: "Decision awaiting your approval",
      body: "Proceed with site C migration on the first weekend of December — proposed by Sarah Chen.",
      href: checkpoint ? `/meetings/${checkpoint.id}?tab=decisions` : "/home",
    },
    {
      kind: "follow-up",
      title: "Renewal contract action is overdue",
      body: "Send updated renewal contract with 24-month term was due yesterday.",
      href: reviewMeeting ? `/meetings/${reviewMeeting.id}?tab=actions` : "/home",
    },
  ];
  for (const seed of notificationSeeds) {
    const existing = await prisma.notification.findFirst({
      where: { userId: demoUserId, title: seed.title },
    });
    if (!existing) {
      await prisma.notification.create({ data: { userId: demoUserId, ...seed } });
    }
  }

  // ── Pending invitation from Alex (quarterly partner review) ──────────────
  const alex = await prisma.user.findUnique({ where: { email: "alex@meetingos.dev" } });
  if (alex) {
    const inviteTitle = "Quarterly partner review — Rivera Consulting";
    const existingInvite = await prisma.calendarEvent.findFirst({
      where: { ownerUserId: alex.id, title: inviteTitle },
    });
    if (!existingInvite) {
      const alexMembership = await prisma.membership.findFirst({ where: { userId: alex.id } });
      const inviteEvent = await prisma.calendarEvent.create({
        data: {
          orgId: alexMembership?.organizationId ?? "demo-org",
          ownerUserId: alex.id,
          title: inviteTitle,
          description: "Quarterly review of the partnership and the Meridian proposal.",
          meetingKind: "client",
          startUtc: hoursFromNow(26),
          endUtc: hoursFromNow(27),
          timeZone: "UTC",
        },
      });
      await prisma.eventParticipant.createMany({
        data: [
          { eventId: inviteEvent.id, emailAddress: alex.email, name: "Alex Rivera", role: "organizer", rsvp: "accepted" },
          { eventId: inviteEvent.id, emailAddress: demo.email, name: demo.name, role: "required", rsvp: "pending" },
        ],
      });
    }
  }

  console.log("workspace: Phase 7 fixtures ensured (checkpoint today, prep block, priorities, approval, notifications, invitation)");
}

main().catch((error) => {
  console.error("reseed failed:", error);
  process.exit(1);
});

/** Alex Rivera fixtures: partner sync (demo participates) + private strategy meeting (no access). Idempotent. */
async function ensureAlexFixtures(demoUserId: string, daysAgo: (n: number, hour?: number) => Date): Promise<void> {
  const { prisma } = await import("../src/lib/server/db");

  // ── Second user hosting a meeting where demo user is a participant ───────
  const alexEmail = "alex@meetingos.dev";
  let alex = await prisma.user.findUnique({ where: { email: alexEmail } });
  if (!alex) {
    const { hashPassword } = await import("../src/lib/server/crypto");
    alex = await prisma.user.create({
      data: {
        email: alexEmail,
        name: "Alex Rivera",
        passwordHash: hashPassword("preview2026"),
        memberships: { create: { role: "owner", organization: { create: { name: "Rivera Consulting" } } } },
      },
    });
  }
  const alexMeeting = await prisma.meetingRecord.findFirst({ where: { userId: alex.id, title: { contains: "Partner sync" } } });
  if (!alexMeeting) {
    const hosted = await prisma.meetingRecord.create({
      data: {
        userId: alex.id,
        title: "Partner sync — Rivera Consulting",
        purpose: "Monthly partner sync between the demo workspace and Rivera Consulting.",
        status: "completed",
        meetingKind: "one-on-one",
        scheduledStartUtc: daysAgo(2, 11),
      },
    });
    const hostedRoom = await prisma.meetingRoom.create({
      data: { meetingRecordId: hosted.id, providerRoomId: `m_${hosted.id}`, status: "ended", endedAt: daysAgo(2, 12) },
    });
    await prisma.meetingWorkspace.create({ data: { meetingRecordId: hosted.id } });
    await prisma.meetingParticipant.create({
      data: { meetingRoomId: hostedRoom.id, userId: demoUserId, name: "Demo User", role: "participant", joinedAt: daysAgo(2, 11), leftAt: daysAgo(2, 12) },
    });
    await prisma.meetingDecision.create({
      data: {
        meetingRecordId: hosted.id,
        title: "Joint proposal for the Meridian account",
        description: "Co-author a proposal for the Meridian opportunity.",
        proposedByName: "Alex Rivera",
        status: "approved",
        decidedAt: daysAgo(2, 11),
      },
    });
    await prisma.meetingDecision.create({
      data: {
        meetingRecordId: hosted.id,
        title: "Internal Rivera rate card (guests excluded)",
        description: "Rivera internal pricing — hidden from guests, visible to member participants per workspace access rules.",
        proposedByName: "Alex Rivera",
        status: "approved",
        visibility: "internal",
        decidedAt: daysAgo(2, 11),
      },
    });
    await prisma.meetingAction.create({
      data: {
        meetingRecordId: hosted.id,
        title: "Draft the Meridian proposal outline",
        ownerName: "Demo User",
        ownerId: demoUserId,
        creatorName: "Alex Rivera",
        status: "assigned",
        dueAt: daysAgo(-4, 17),
      },
    });
    // Alex's PRIVATE notes in the shared meeting — must never be indexed for demo.
    const alexPrivateNotes = await prisma.meetingNoteDoc.create({
      data: { meetingRecordId: hosted.id, visibility: "private", ownerId: alex.id, category: "meeting" },
    });
    let alexPos = 0;
    for (const block of [
      { type: "heading", text: "Rivera private prep — partner sync" },
      { type: "bullet", text: "Confidential: Rivera margin floor on the Meridian deal is 22%." },
      { type: "bullet", text: "Confidential: do not reveal the rate card to guests." },
    ]) {
      await prisma.meetingNoteBlock.create({
        data: { docId: alexPrivateNotes.id, position: alexPos++, type: block.type, text: block.text, updatedByName: "Alex Rivera" },
      });
    }
  }

  // ── Alex's second meeting: NO demo access at all (isolation test) ────────
  const alexPrivateMeeting = await prisma.meetingRecord.findFirst({
    where: { userId: alex.id, title: { contains: "Private strategy" } },
  });
  if (!alexPrivateMeeting) {
    const strategy = await prisma.meetingRecord.create({
      data: {
        userId: alex.id,
        title: "Rivera private strategy — board review",
        purpose: "Internal Rivera Consulting strategy session. Demo user is not a participant.",
        status: "completed",
        meetingKind: "board",
        scheduledStartUtc: daysAgo(6, 13),
      },
    });
    await prisma.meetingDecision.create({
      data: {
        meetingRecordId: strategy.id,
        title: "Meridian pilot — revised proposal before the board review",
        description: "Confidential Rivera strategy: reprice the Meridian pilot at a 30% margin floor.",
        proposedByName: "Alex Rivera",
        status: "approved",
        decidedAt: daysAgo(6, 13),
      },
    });
  }
}

/**
 * Phase 8 fixtures — People & Relationships demo material, all scoped to the
 * demo user: organizations with affiliations (current + previous roles),
 * relationship tags, private/shared notes, contact-linked follow-ups, a
 * second identity on one person, and an unmerged duplicate pair (Sarah Chen /
 * Sarah Chen (Northwind)) so duplicate resolution has real material.
 * Idempotent: keyed on unique columns, safe on every reseed.
 */
async function ensurePhase8Fixtures(demoUserId: string, demoEmail: string): Promise<void> {
  const { prisma } = await import("../src/lib/server/db");

  // ── Relationship tags ────────────────────────────────────────────────────
  const tagSeeds = [
    { label: "Client", colorToken: "brand" },
    { label: "Partner", colorToken: "sky" },
    { label: "Colleague", colorToken: "slate" },
    { label: "Advisor", colorToken: "violet" },
    { label: "Prospect", colorToken: "amber" },
    { label: "Supplier", colorToken: "emerald" },
  ];
  const tagByKey = new Map<string, { id: string }>();
  for (const tag of tagSeeds) {
    const labelKey = tag.label.toLowerCase();
    const row = await prisma.contactTag.upsert({
      where: { userId_labelKey: { userId: demoUserId, labelKey } },
      create: { userId: demoUserId, label: tag.label, labelKey, colorToken: tag.colorToken },
      update: {},
    });
    tagByKey.set(labelKey, row);
  }

  // ── Professional organizations (NOT tenants — demo's contact orgs) ──────
  const orgSeeds = [
    { name: "Northwind Traders", industry: "Retail logistics", website: "https://northwind.example", description: "Retail logistics group — the flagship rollout account.", logoToken: "brand", location: "Chicago, IL" },
    { name: "Meridian Health", industry: "Healthcare", website: "https://meridianhealth.example", description: "Regional healthcare network evaluating MeetingOS for clinical ops.", logoToken: "emerald", location: "Boston, MA" },
    { name: "VectorSearch", industry: "Developer tools", website: "https://vectorsearch.co", description: "Search infrastructure partner — co-marketing and technical alliance.", logoToken: "sky", location: "Remote" },
    { name: "Sakura Labs", industry: "Robotics", website: "https://sakuralabs.jp", description: "Robotics startup evaluating MeetingOS for their design reviews.", logoToken: "amber", location: "Tokyo, JP" },
    { name: "Atlas Manufacturing", industry: "Industrial manufacturing", website: "https://atlas-mfg.example", description: "Manufacturing supplier for the hardware pilot.", logoToken: "rose", location: "Detroit, MI" },
    { name: "Lumen Analytics", industry: "Data & analytics", website: "https://lumenanalytics.io", description: "Analytics consultancy running the engagement survey project.", logoToken: "violet", location: "Austin, TX" },
    { name: "Fischer & Braun", industry: "Legal", website: "https://fischer-braun.de", description: "Legal counsel for the EU rollout contracts.", logoToken: "slate", location: "Munich, DE" },
    { name: "Rivera Consulting", industry: "Consulting", website: "https://rivera-consulting.example", description: "Independent consulting partnership with Alex Rivera.", logoToken: "sky", location: "Remote" },
  ];
  const orgByName = new Map<string, { id: string }>();
  for (const org of orgSeeds) {
    const nameKey = org.name.toLowerCase();
    const row = await prisma.contactOrganization.upsert({
      where: { userId_nameKey: { userId: demoUserId, nameKey } },
      create: { userId: demoUserId, ...org, nameKey },
      update: {},
    });
    orgByName.set(org.name, row);
  }

  // ── Contact profiles: enrichment + affiliations + tags + identities ──────
  // ensureContact guarantees the canonical Contact row exists (it normally
  // comes from inbox/calendar sightings) and returns it.
  async function ensureContact(email: string, name: string, source = "inbox") {
    return prisma.contact.upsert({
      where: { userId_emailAddress: { userId: demoUserId, emailAddress: email } },
      create: { userId: demoUserId, emailAddress: email, name, source },
      update: {},
    });
  }
  async function ensureIdentity(email: string, contactId: string, source: string, label = "work") {
    await prisma.contactIdentity.upsert({
      where: { userId_kind_value: { userId: demoUserId, kind: "email", value: email } },
      create: { userId: demoUserId, contactId, kind: "email", value: email, label, source },
      update: {},
    });
  }
  async function ensureAffiliation(contactId: string, organizationId: string, title: string, opts: { isPrimary?: boolean; endDate?: Date } = {}) {
    await prisma.contactAffiliation.upsert({
      where: { contactId_organizationId: { contactId, organizationId } },
      create: { contactId, organizationId, title, isPrimary: opts.isPrimary ?? false, endDate: opts.endDate },
      update: {},
    });
  }
  async function ensureAssignment(contactId: string, tagLabelKey: string) {
    const tag = tagByKey.get(tagLabelKey);
    if (!tag) return;
    await prisma.contactTagAssignment.upsert({
      where: { contactId_tagId: { contactId, tagId: tag.id } },
      create: { contactId, tagId: tag.id },
      update: {},
    });
  }

  const monthsAgo = (n: number) => {
    const d = new Date();
    d.setUTCMonth(d.getUTCMonth() - n);
    return d;
  };

  // Sarah Chen — Meridian Health (current) + Northwind (previous). This and
  // "Sarah Chen (Northwind)" form the demo duplicate pair (unmerged).
  const sarah = await ensureContact("sarah.chen@meridianhealth.com", "Sarah Chen");
  await prisma.contact.update({
    where: { id: sarah.id },
    data: {
      title: "Director of Clinical Operations",
      phone: "+1 617 555 0142",
      location: "Boston, MA",
      avatarToken: "violet",
      isStarred: true,
    },
  });
  await ensureIdentity("sarah.chen@meridianhealth.com", sarah.id, "inbox");
  await ensureAffiliation(sarah.id, orgByName.get("Meridian Health")!.id, "Director of Clinical Operations", { isPrimary: true });
  await ensureAffiliation(sarah.id, orgByName.get("Northwind Traders")!.id, "Program Lead", { endDate: monthsAgo(9) });
  await ensureAssignment(sarah.id, "client");

  // Sarah Chen (Northwind) — the calendar-side identity of the same person.
  const sarahNw = await ensureContact("sarah.chen@northwind.example", "Sarah Chen (Northwind)", "calendar");
  await ensureIdentity("sarah.chen@northwind.example", sarahNw.id, "calendar");
  await ensureAssignment(sarahNw.id, "client");

  // David Park — Northwind IT lead.
  const david = await ensureContact("david.park@northwind.example", "David Park (Northwind)", "calendar");
  await prisma.contact.update({
    where: { id: david.id },
    data: { title: "IT Operations Manager", phone: "+1 312 555 0177", location: "Chicago, IL", avatarToken: "brand" },
  });
  await ensureIdentity("david.park@northwind.example", david.id, "calendar");
  await ensureAffiliation(david.id, orgByName.get("Northwind Traders")!.id, "IT Operations Manager", { isPrimary: true });
  await ensureAssignment(david.id, "client");

  // Daniel Okafor — Northwind Logistics + a personal email identity (multiple
  // identities, one profile, no duplicate).
  const daniel = await ensureContact("d.okafor@northwind-logistics.com", "Daniel Okafor");
  await prisma.contact.update({
    where: { id: daniel.id },
    data: { title: "Logistics Lead", location: "Chicago, IL", avatarToken: "emerald" },
  });
  await ensureIdentity("d.okafor@northwind-logistics.com", daniel.id, "inbox");
  await ensureIdentity("d.okafor@gmail.example", daniel.id, "manual", "personal");
  await ensureAffiliation(daniel.id, orgByName.get("Northwind Traders")!.id, "Logistics Lead", { isPrimary: true });
  await ensureAssignment(daniel.id, "client");

  // Remaining professional network.
  const james = await ensureContact("james.park@vectorsearch.co", "James Park");
  await prisma.contact.update({ where: { id: james.id }, data: { title: "VP Engineering", avatarToken: "sky" } });
  await ensureIdentity("james.park@vectorsearch.co", james.id, "inbox");
  await ensureAffiliation(james.id, orgByName.get("VectorSearch")!.id, "VP Engineering", { isPrimary: true });
  await ensureAssignment(james.id, "partner");

  const webb = await ensureContact("m.webb@atlas-mfg.com", "Marcus Webb");
  await prisma.contact.update({ where: { id: webb.id }, data: { title: "Procurement Manager", avatarToken: "rose" } });
  await ensureIdentity("m.webb@atlas-mfg.com", webb.id, "inbox");
  await ensureAffiliation(webb.id, orgByName.get("Atlas Manufacturing")!.id, "Procurement Manager", { isPrimary: true });
  await ensureAssignment(webb.id, "supplier");

  const watanabe = await ensureContact("watanabe@sakuralabs.jp", "Kenji Watanabe");
  await prisma.contact.update({ where: { id: watanabe.id }, data: { title: "Head of Product", location: "Tokyo, JP", avatarToken: "amber" } });
  await ensureIdentity("watanabe@sakuralabs.jp", watanabe.id, "inbox");
  await ensureAffiliation(watanabe.id, orgByName.get("Sakura Labs")!.id, "Head of Product", { isPrimary: true });
  await ensureAssignment(watanabe.id, "prospect");

  const fischer = await ensureContact("e.fischer@fischer-braun.de", "Elena Fischer");
  await prisma.contact.update({ where: { id: fischer.id }, data: { title: "Managing Partner", location: "Munich, DE", avatarToken: "slate" } });
  await ensureIdentity("e.fischer@fischer-braun.de", fischer.id, "inbox");
  await ensureAffiliation(fischer.id, orgByName.get("Fischer & Braun")!.id, "Managing Partner", { isPrimary: true });
  await ensureAssignment(fischer.id, "partner");

  const ava = await ensureContact("ava@lumenanalytics.io", "Ava Novak");
  await prisma.contact.update({ where: { id: ava.id }, data: { title: "Data Analyst", avatarToken: "violet" } });
  await ensureIdentity("ava@lumenanalytics.io", ava.id, "inbox");
  await ensureAffiliation(ava.id, orgByName.get("Lumen Analytics")!.id, "Data Analyst", { isPrimary: true });
  await ensureAssignment(ava.id, "client");

  const priya = await ensureContact("priya.sharma@meetingos.dev", "Priya Sharma");
  await prisma.contact.update({ where: { id: priya.id }, data: { title: "Product Designer", avatarToken: "sky" } });
  await ensureIdentity("priya.sharma@meetingos.dev", priya.id, "inbox");
  await ensureAssignment(priya.id, "colleague");

  const tomas = await ensureContact("tomas.rivera@meetingos.dev", "Tomás Rivera");
  await prisma.contact.update({ where: { id: tomas.id }, data: { title: "Software Engineer", avatarToken: "emerald" } });
  await ensureIdentity("tomas.rivera@meetingos.dev", tomas.id, "inbox");
  await ensureAssignment(tomas.id, "colleague");

  // ── Archive the automated senders (decluttered directory, archive filter) ─
  for (const robot of [
    "noreply@atlassian.com",
    "updates@lumenanalytics.io",
    "security-noreply@linkedin.com",
    "itinerary@travel-partner.example",
    "cfp@saa-conference.example",
  ]) {
    await prisma.contact.updateMany({
      where: { userId: demoUserId, emailAddress: robot, archivedAt: null },
      data: { archivedAt: new Date() },
    });
  }

  // ── Notes (private + shared) ─────────────────────────────────────────────
  const existingPrivate = await prisma.contactNote.findFirst({
    where: { contactId: sarah.id, authorId: demoUserId, visibility: "private", body: { startsWith: "Sarah prefers" } },
  });
  if (!existingPrivate) {
    await prisma.contactNote.create({
      data: {
        contactId: sarah.id,
        authorId: demoUserId,
        visibility: "private",
        pinned: true,
        body: "Sarah prefers early-morning calls (07:30–09:00 her time). Mentioned the Meridian budget approval lands in January — do not quote pricing before that.",
      },
    });
  }
  const existingShared = await prisma.contactNote.findFirst({
    where: { contactId: david.id, visibility: "shared", body: { startsWith: "David owns" } },
  });
  if (!existingShared) {
    await prisma.contactNote.create({
      data: {
        contactId: david.id,
        authorId: demoUserId,
        visibility: "shared",
        body: "David owns the Northwind IT side of the migration — route technical cutover questions to him before escalating to Sarah.",
      },
    });
  }

  // ── Contact-linked follow-ups (flow into Home priorities + People) ──────
  const followUpSeeds = [
    {
      contactWhere: { userId: demoUserId, emailAddress: "sarah.chen@meridianhealth.com" },
      title: "Send Sarah the revised Meridian pilot timeline",
      detail: "She asked for the updated rollout milestones during the last exchange.",
      dueAt: new Date(Date.now() + 26 * 3_600_000),
    },
    {
      contactWhere: { userId: demoUserId, emailAddress: "david.park@northwind.example" },
      title: "Confirm Northwind renewal terms with David",
      detail: "Follow up on the term sheet after the migration checkpoint.",
      dueAt: new Date(Date.now() + 3 * 24 * 3_600_000),
    },
  ];
  for (const seed of followUpSeeds) {
    const contact = await prisma.contact.findFirst({ where: seed.contactWhere, select: { id: true } });
    if (!contact) continue;
    const existing = await prisma.followUp.findFirst({
      where: { userId: demoUserId, contactId: contact.id, title: seed.title },
    });
    if (!existing) {
      await prisma.followUp.create({
        data: {
          userId: demoUserId,
          contactId: contact.id,
          origin: "user",
          title: seed.title,
          detail: seed.detail,
          dueAt: seed.dueAt,
          status: "open",
        },
      });
    }
  }

  console.log("people: Phase 8 fixtures ensured (orgs, affiliations, tags, notes, follow-ups, duplicate pair)");
}
