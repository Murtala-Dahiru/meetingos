import type { ChatProfile } from "@prisma/client";
import type { Availability, PresenceState, PresenceView, ProfileSettings } from "@/lib/communicate/model";
import { dayKeyInZone, minutesOfDayInZone, weekdayOfDayKey } from "@/lib/calendar/tz";
import { prisma } from "@/lib/server/db";
import { done, type Result, type Viewer } from "./access";
import { later, publish } from "./events";
import { photosOf, visibleTo } from "./photos";

/**
 * Who is there. An open window reports once a minute; silence for longer
 * than two reports means offline. Whether somebody is in a call or meeting
 * comes from those records. A person sees the presence of people they share
 * an organization or a conversation with, and nobody else's.
 */

const GONE_MS = 150_000;
const IDLE_MS = 5 * 60_000;

export async function heartbeat(viewer: Viewer, active: boolean): Promise<Result> {
  const now = new Date();
  const before = await prisma.chatProfile.findUnique({ where: { userId: viewer.id }, select: { availability: true, availabilityUntil: true, lastSeenAt: true, lastActiveAt: true } });
  const after = await prisma.chatProfile.upsert({
    where: { userId: viewer.id },
    create: { userId: viewer.id, lastSeenAt: now, lastActiveAt: now },
    update: { lastSeenAt: now, ...(active ? { lastActiveAt: now } : {}) },
  });
  // Coming back is worth telling at once; going away is noticed with the next minute's look.
  if (stateOf(before, null, now) !== stateOf(after, null, now)) later(() => presenceChanged(viewer.id));
  return done(undefined);
}

const running = (until: Date | null, now: Date) => !until || until > now;

export function stateOf(profile: Pick<ChatProfile, "availability" | "availabilityUntil" | "lastSeenAt" | "lastActiveAt"> | null, busy: "in-call" | "in-meeting" | null, now: Date): PresenceState {
  const chosen: Availability = profile && running(profile.availabilityUntil, now) ? (profile.availability as Availability) : "auto";
  // "Appear offline" hides everything else, too.
  if (chosen === "offline") return "offline";
  const here = profile?.lastSeenAt ? now.getTime() - profile.lastSeenAt.getTime() < GONE_MS : false;
  if (busy) return busy;
  if (chosen === "dnd") return "dnd";
  if (!here) return "offline";
  if (chosen === "away") return "away";
  return profile?.lastActiveAt && now.getTime() - profile.lastActiveAt.getTime() < IDLE_MS ? "online" : "away";
}

export async function presenceOf(viewer: Viewer, userIds: string[]): Promise<Result<PresenceView[]>> {
  const now = new Date();
  const people = await prisma.user.findMany({
    where: {
      id: { in: userIds.slice(0, 200) },
      ...visibleTo(viewer.id),
    },
    select: {
      id: true,
      chatProfile: true,
      schedulingPreference: { select: { timeZone: true } },
      availabilityProfiles: { where: { isDefault: true }, take: 1, select: { timeZone: true, rules: { select: { weekday: true, startMinute: true, endMinute: true } } } },
      chatCallSeats: { where: { status: "joined", call: { status: "active" } }, take: 1, select: { id: true } },
      meetingParticipants: { where: { removedAt: null, sessions: { some: { leftAt: null, state: { in: ["connected", "reconnecting"] }, joinedAt: { gt: new Date(now.getTime() - 12 * 3_600_000) } } } }, take: 1, select: { id: true } },
    },
  });
  const photos = await photosOf(people.map((person) => person.id));
  return done(
    people.map((person) => {
      const profile = person.chatProfile;
      const hours = person.availabilityProfiles[0];
      const timeZone = hours?.timeZone ?? person.schedulingPreference?.timeZone ?? null;
      const state = stateOf(profile, person.chatCallSeats.length ? "in-call" : person.meetingParticipants.length ? "in-meeting" : null, now);
      const status = profile && running(profile.statusUntil, now);
      const hidden = profile?.availability === "offline" && running(profile.availabilityUntil, now);
      return {
        userId: person.id,
        state,
        statusEmoji: status ? profile.statusEmoji : "",
        statusText: status ? profile.statusText : "",
        lastActiveAt: profile?.shareLastActive && !hidden ? (profile.lastActiveAt?.toISOString() ?? null) : null,
        photo: photos.get(person.id) ?? null,
        timeZone,
        working: timeZone && hours?.rules.length ? isWorking(hours.rules, timeZone, now) : null,
      };
    }),
  );
}

export function isWorking(rules: { weekday: number; startMinute: number; endMinute: number }[], timeZone: string, at: Date): boolean {
  const day = weekdayOfDayKey(dayKeyInZone(at, timeZone));
  const minute = minutesOfDayInZone(at, timeZone);
  return rules.some((rule) => {
    const overnight = rule.endMinute <= rule.startMinute;
    if (rule.weekday === day && minute >= rule.startMinute && (overnight || minute < rule.endMinute)) return true;
    return overnight && (rule.weekday + 1) % 7 === day && minute < rule.endMinute;
  });
}

export function settingsOf(profile: ChatProfile | null): ProfileSettings {
  const now = new Date();
  const chosen = profile && running(profile.availabilityUntil, now);
  const status = profile && running(profile.statusUntil, now);
  return {
    availability: chosen ? (profile.availability as Availability) : "auto",
    availabilityUntil: chosen ? (profile.availabilityUntil?.toISOString() ?? null) : null,
    statusEmoji: status ? profile.statusEmoji : "",
    statusText: status ? profile.statusText : "",
    statusUntil: status ? (profile.statusUntil?.toISOString() ?? null) : null,
    shareLastActive: profile?.shareLastActive ?? true,
    readReceipts: profile?.readReceipts ?? true,
    notifyDirect: profile?.notifyDirect ?? true,
    notifyMentions: profile?.notifyMentions ?? true,
    notifyThreads: profile?.notifyThreads ?? true,
    notifyCalls: profile?.notifyCalls ?? true,
    sound: profile?.sound ?? true,
  };
}

export async function getSettings(viewer: Viewer): Promise<Result<ProfileSettings>> {
  return done(settingsOf(await prisma.chatProfile.findUnique({ where: { userId: viewer.id } })));
}

export async function saveSettings(viewer: Viewer, change: Partial<ProfileSettings>): Promise<Result<ProfileSettings>> {
  const { availabilityUntil, statusUntil, ...rest } = change;
  const data = {
    ...rest,
    ...(availabilityUntil !== undefined ? { availabilityUntil: availabilityUntil ? new Date(availabilityUntil) : null } : {}),
    ...(statusUntil !== undefined ? { statusUntil: statusUntil ? new Date(statusUntil) : null } : {}),
  };
  const profile = await prisma.chatProfile.upsert({ where: { userId: viewer.id }, create: { userId: viewer.id, ...data }, update: data });
  if (change.availability !== undefined || change.statusText !== undefined || change.statusEmoji !== undefined) later(() => presenceChanged(viewer.id));
  return done(settingsOf(profile));
}

/** The people who have this person in a direct conversation see it at once; others within a minute. */
export async function presenceChanged(userId: string): Promise<void> {
  const rows = await prisma.chatMember.findMany({ where: { conversation: { kind: "direct", members: { some: { userId } } } }, select: { userId: true }, take: 500 });
  publish([userId, ...rows.map((row) => row.userId)], { k: "presence", u: userId });
}
