import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { listMemberships } from "@/lib/server/tenant";
import { TX } from "./contacts";
import { labelKey, markFields } from "./model";

/**
 * Sample people for Demo Mode, around the sample mailbox and calendar. Only
 * the demo identity gets them, once. Every name and address is made up.
 */

const DEMO_EMAIL = "demo@meetingos.dev";
const DAY = 86_400_000;

const ORGANIZATIONS = [
  { name: "Meridian Health", industry: "Healthcare", website: "https://meridianhealth.example", location: "Boston", description: "Clinical operations platform. Second renewal is due next quarter.", tag: "Client" },
  { name: "Northwind Traders", industry: "Logistics", website: "https://northwind.example", location: "Chicago", description: "", tag: "Client" },
  { name: "Fischer & Braun", industry: "Legal", website: "https://fischer-braun.example", location: "Munich", description: "Counsel for the European contracts.", tag: "Partner" },
  { name: "Atlas Manufacturing", industry: "Manufacturing", website: null, location: null, description: "", tag: "Supplier" },
  { name: "Sakura Labs", industry: "Software", website: null, location: "Tokyo", description: "", tag: null },
];
const TAGS = [["Client", "violet"], ["Partner", "emerald"], ["Supplier", "amber"], ["Design review", "sky"]] as const;

type Role = [organization: string, title: string, until?: number];
const PEOPLE: { email: string; name: string; title: string; phone?: string; location?: string; color?: string; star?: boolean; tags: string[]; roles: Role[]; also?: string[] }[] = [
  { email: "sarah.chen@meridianhealth.com", name: "Sarah Chen", title: "Director of Clinical Operations", phone: "+1 617 555 0142", location: "Boston", color: "violet", star: true, tags: ["Client", "Design review"], roles: [["Meridian Health", "Director of Clinical Operations"], ["Northwind Traders", "Program Lead", 270]] },
  { email: "sarah.chen@northwind.example", name: "Sarah Chen (Northwind)", title: "Program Lead", tags: ["Client"], roles: [["Northwind Traders", "Program Lead"]] },
  { email: "david.park@northwind.example", name: "David Park", title: "IT Operations Manager", phone: "+1 312 555 0177", location: "Chicago", tags: ["Client"], roles: [["Northwind Traders", "IT Operations Manager"]] },
  { email: "d.okafor@northwind-logistics.com", name: "David Okafor", title: "Logistics Lead", location: "Chicago", color: "emerald", star: true, tags: ["Client"], roles: [["Northwind Traders", "Logistics Lead"]], also: ["d.okafor@home.example"] },
  { email: "m.webb@atlas-mfg.com", name: "Marcus Webb", title: "Procurement Manager", color: "rose", tags: ["Supplier"], roles: [["Atlas Manufacturing", "Procurement Manager"]] },
  { email: "watanabe@sakuralabs.jp", name: "Kenji Watanabe", title: "Head of Product", location: "Tokyo", color: "amber", tags: [], roles: [["Sakura Labs", "Head of Product"]] },
  { email: "e.fischer@fischer-braun.de", name: "Elena Fischer", title: "Managing Partner", location: "Munich", tags: ["Partner"], roles: [["Fischer & Braun", "Managing Partner"]] },
];

export async function seedDemoPeople(user: { id: string; email: string }): Promise<void> {
  if (user.email !== DEMO_EMAIL || (await prisma.contactOrganization.count({ where: { userId: user.id } })) > 0) return;
  const userId = user.id;
  const workspace = (await listMemberships(userId))[0]?.organizationId;
  const now = Date.now();
  const at = (days: number, hour = 10) => new Date(new Date(now + days * DAY).setUTCHours(hour, 0, 0, 0));

  await prisma.$transaction(async (tx) => {
    await tx.contactOrganization.createMany({ skipDuplicates: true, data: ORGANIZATIONS.map(({ tag: _tag, ...item }) => ({ userId, nameKey: labelKey(item.name), ...item })) });
    await tx.contactTag.createMany({ skipDuplicates: true, data: TAGS.map(([label, colorToken]) => ({ userId, label, labelKey: labelKey(label), colorToken })) });
    // Most of them are known already, from the sample mail and calendar.
    await tx.contact.createMany({ skipDuplicates: true, data: PEOPLE.map((person) => ({ userId, emailAddress: person.email, name: person.name, source: "calendar" })) });
    const [organizations, tags, contacts] = await Promise.all([
      tx.contactOrganization.findMany({ where: { userId }, select: { id: true, name: true } }),
      tx.contactTag.findMany({ where: { userId }, select: { id: true, label: true } }),
      tx.contact.findMany({ where: { userId, emailAddress: { in: PEOPLE.map((person) => person.email) } }, select: { id: true, emailAddress: true } }),
    ]);
    const organizationId = new Map(organizations.map((item) => [item.name, item.id]));
    const tagId = new Map(tags.map((item) => [item.label, item.id]));
    const contactId = new Map(contacts.map((item) => [item.emailAddress, item.id]));
    for (const person of PEOPLE) {
      await tx.contact.update({
        where: { id: contactId.get(person.email)! },
        data: {
          name: person.name, title: person.title, organization: person.roles[0]![0], phone: person.phone, location: person.location, avatarToken: person.color ?? "brand", isStarred: person.star ?? false,
          fieldSourcesJson: markFields("{}", ["name", "title", "organization", ...(person.phone ? (["phone"] as const) : []), ...(person.location ? (["location"] as const) : [])], "manual"),
        },
      });
    }
    await tx.contactIdentity.createMany({
      skipDuplicates: true,
      data: PEOPLE.flatMap((person) => [person.email, ...(person.also ?? [])].map((value, index) => ({ userId, contactId: contactId.get(person.email)!, kind: "email", value, label: index ? "personal" : "work", source: index ? "manual" : "calendar", isPrimary: index === 0 }))),
    });
    await tx.contactAffiliation.createMany({
      skipDuplicates: true,
      data: PEOPLE.flatMap((person) => person.roles.map(([name, title, until], index) => ({ contactId: contactId.get(person.email)!, organizationId: organizationId.get(name)!, title, isPrimary: index === 0, endDate: until ? at(-until) : null }))),
    });
    await tx.contactTagAssignment.createMany({ skipDuplicates: true, data: PEOPLE.flatMap((person) => person.tags.map((label) => ({ contactId: contactId.get(person.email)!, tagId: tagId.get(label)! }))) });
    await tx.contactOrganizationTag.createMany({ skipDuplicates: true, data: ORGANIZATIONS.flatMap((item) => (item.tag ? [{ organizationId: organizationId.get(item.name)!, tagId: tagId.get(item.tag)! }] : [])) });

    const [sarah, okafor, elena] = ["sarah.chen@meridianhealth.com", "d.okafor@northwind-logistics.com", "e.fischer@fischer-braun.de"].map((email) => contactId.get(email)!) as [string, string, string];
    await tx.contactNote.createMany({
      data: [
        { contactId: sarah, authorId: userId, pinned: true, format: "html", body: "<p>Prefers a short agenda the day before. <strong>Budget sign-off</strong> sits with her finance lead, not with her.</p>" },
        { contactId: sarah, authorId: userId, format: "html", body: "<p>Asked about:</p><ul><li>single sign-on for clinics</li><li>data residency in the EU</li></ul>" },
        { contactId: okafor, authorId: userId, format: "html", body: "<p>Met at the logistics meetup. Easiest to reach before 9.</p>" },
      ],
    });
    await tx.followUp.createMany({
      data: [
        { userId, contactId: sarah, origin: "user", title: "Send the pilot timeline", dueAt: at(2, 15), direction: "mine", reminderNotifiedAt: null },
        { userId, contactId: okafor, origin: "user", title: "Confirm the warehouse visit", dueAt: at(-1, 9), direction: "mine", reminderNotifiedAt: new Date() },
        { userId, contactId: elena, origin: "user", title: "Comments on the contract draft", dueAt: at(5, 12), direction: "waiting", reminderNotifiedAt: null },
      ],
    });
    if (!workspace) return;
    await tx.calendarEvent.create({
      data: {
        orgId: workspace, ownerUserId: userId, title: "Clinic rollout check-in", description: "Dates for the next two clinics.", startUtc: at(1, 15), endUtc: new Date(at(1, 15).getTime() + 1_800_000), status: "confirmed", source: "user",
        participants: { create: [{ name: "Sarah Chen", emailAddress: "sarah.chen@meridianhealth.com", contactId: sarah, rsvp: "accepted" }] },
      } satisfies Prisma.CalendarEventUncheckedCreateInput,
    });
    const event = await tx.calendarEvent.create({
      data: {
        orgId: workspace, ownerUserId: userId, title: "Pilot review with Meridian", description: "Results of the first four weeks and what comes next.", startUtc: at(-6, 14), endUtc: at(-6, 15), status: "confirmed", source: "user",
        participants: { create: [{ name: "Sarah Chen", emailAddress: "sarah.chen@meridianhealth.com", contactId: sarah, rsvp: "accepted" }, { name: "David Okafor", emailAddress: "d.okafor@northwind-logistics.com", contactId: okafor, rsvp: "accepted" }] },
      } satisfies Prisma.CalendarEventUncheckedCreateInput,
      select: { id: true },
    });
    await tx.meetingRecord.create({
      data: {
        organizationId: workspace, userId, calendarEventId: event.id, title: "Pilot review with Meridian", purpose: "Results of the first four weeks and what comes next.", status: "completed", scheduledStartUtc: at(-6, 14),
        decisions: { create: [{ title: "Extend the pilot to three clinics", status: "approved", decidedAt: at(-6, 15), ownerName: "Sarah Chen", outcome: "Starts with Boston and Worcester, Lowell follows a month later." }, { title: "Move reporting to a weekly rhythm", status: "proposed" }] },
        actions: { create: [{ title: "Share the clinic contact list", ownerName: "Sarah Chen", status: "assigned", dueAt: at(-2, 17) }, { title: "Prepare the revised quote", ownerId: userId, ownerName: "Demo User", status: "assigned", dueAt: at(3, 17) }, { title: "Collect feedback from the first clinic", ownerId: userId, ownerName: "Demo User", status: "completed", completedAt: at(-3, 11), completedById: userId }] },
        documents: { create: [{ kind: "link", name: "Pilot results, first four weeks", url: "https://example.com/pilot-results", uploaderName: "Demo User" }] },
      } satisfies Prisma.MeetingRecordUncheckedCreateInput,
    });
  }, TX);
}
