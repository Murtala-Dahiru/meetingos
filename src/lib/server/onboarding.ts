import "server-only";
import { z } from "zod";
import { isTimeZone } from "@/lib/calendar/tz";
import { prisma } from "@/lib/server/db";
import { sameName } from "@/lib/server/same-name";
import { ensureDefaultProfile, ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { photosOf } from "@/lib/server/communicate/photos";
import { acceptInvitation, createOrganization, invitationsFor } from "@/lib/server/orgs/service";
import { reportError } from "@/lib/server/report-error";
import { getOwnProfile, saveOwnProfile } from "@/lib/server/people/profiles";
import type { SessionUser } from "@/lib/server/session";
import { listMemberships } from "@/lib/server/tenant";

/** What the setup of an account shows and saves. Everything goes to the records the rest of MeetingOS reads. */

export const onboardingSchema = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("profile"),
    name: z.string().trim().min(2, "Enter your full name.").max(120),
    title: z.string().trim().max(120),
    handle: z.string().trim().max(31),
    timeZone: z.string().refine(isTimeZone, "Choose a time zone."),
  }),
  // One entry per step: a step listed twice makes the whole schema throw.
  z.discriminatedUnion("choice", [
    z.object({ step: z.literal("workspace"), choice: z.literal("keep") }),
    z.object({ step: z.literal("workspace"), choice: z.literal("create"), name: z.string().trim().min(2, "Use at least 2 characters.").max(80) }),
    z.object({ step: z.literal("workspace"), choice: z.literal("join"), invitationId: z.string().min(1).max(60) }),
  ]),
  z.object({
    step: z.literal("preferences"),
    /** Left out when the person has set detailed hours already. */
    hours: z
      .object({ days: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one day.").max(7), start: z.number().int().min(0).max(1439), end: z.number().int().min(1).max(1440) })
      .refine((hours) => hours.end > hours.start, "The day has to end after it starts.")
      .nullable(),
    followUpReminders: z.boolean(),
  }),
  z.object({ step: z.literal("later") }),
]);
export type OnboardingInput = z.output<typeof onboardingSchema>;
type Saved = { ok: true; organizationId?: string } | { ok: false; code: string; message: string };

function without<T>(part: string, error: unknown, instead: T): T {
  reportError(error, { where: `onboarding ${part}`, kind: "job" });
  return instead;
}

export async function loadOnboarding(user: SessionUser) {
  const [profile, preference, hours, memberships, invitations, photos] = await Promise.all([
    getOwnProfile(user),
    ensureSchedulingPreference(user.id),
    ensureDefaultProfile(user.id),
    listMemberships(user.id),
    // Nice to have: the setup works without them.
    invitationsFor(user).catch((error) => without("invitations", error, [])),
    photosOf([user.id]).catch((error) => without("photo", error, new Map<string, string>())),
  ]);
  const first = hours.rules[0];
  const simple = first !== undefined && hours.rules.every((rule) => rule.startMinute === first.startMinute && rule.endMinute === first.endMinute) && new Set(hours.rules.map((rule) => rule.weekday)).size === hours.rules.length;
  return {
    email: user.email,
    photo: photos.get(user.id) ?? null,
    name: profile.name,
    title: profile.title,
    handle: profile.handle,
    timeZone: preference.timeZoneSetAt ? preference.timeZone : null,
    organizations: memberships.filter((item) => !item.personal).map((item) => ({ id: item.organizationId, name: item.name, role: item.role })),
    invitations,
    hours: simple ? { days: hours.rules.map((rule) => rule.weekday).sort(), start: first.startMinute, end: first.endMinute } : null,
    followUpReminders: preference.followUpReminders,
  };
}
export type OnboardingData = Awaited<ReturnType<typeof loadOnboarding>>;

export async function saveOnboarding(user: SessionUser, input: Exclude<OnboardingInput, { step: "later" }>): Promise<Saved> {
  if (input.step === "profile") {
    const saved = await saveOwnProfile(user, { name: input.name, title: input.title, handle: input.handle });
    if (!saved.ok) return saved;
    await ensureSchedulingPreference(user.id);
    await prisma.schedulingPreference.update({ where: { userId: user.id }, data: { timeZone: input.timeZone, timeZoneSetAt: new Date() } });
    return { ok: true };
  }
  if (input.step === "workspace") {
    if (input.choice === "keep") return { ok: true };
    if (input.choice === "join") {
      const joined = await acceptInvitation(user, { id: input.invitationId });
      return joined.ok ? { ok: true, organizationId: joined.data.organizationId } : joined;
    }
    // A repeated request, or somebody coming back to this step, gets the same organization again.
    const mine = await prisma.organization.findFirst({
      where: { createdById: user.id, personal: false, name: sameName(input.name.replace(/\s+/g, " ")), memberships: { some: { userId: user.id } } },
      select: { id: true },
    });
    if (mine) return { ok: true, organizationId: mine.id };
    const made = await createOrganization(user.id, input.name);
    return made.ok ? { ok: true, organizationId: made.data.id } : made;
  }
  await ensureSchedulingPreference(user.id);
  await prisma.schedulingPreference.update({ where: { userId: user.id }, data: { followUpReminders: input.followUpReminders } });
  if (input.hours) {
    const { days, start, end } = input.hours;
    const profile = await ensureDefaultProfile(user.id);
    await prisma.$transaction([
      prisma.availabilityRule.deleteMany({ where: { profileId: profile.id } }),
      prisma.availabilityRule.createMany({ data: [...new Set(days)].map((weekday) => ({ profileId: profile.id, weekday, startMinute: start, endMinute: end })) }),
    ]);
  }
  return { ok: true };
}
