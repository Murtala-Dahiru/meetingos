/** Whose address is it: main, listed, seen in mail. */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { upsertContactsFromSightings } from "@/lib/server/inbox/contacts";
import { applyRelationOp, createContact, updateContact } from "@/lib/server/people/contacts";
import { syncContactIdentities } from "@/lib/server/people/identities";
import { contactCreateSchema } from "@/lib/server/people/model";
import { createOrganization, deleteOrganization, listOrganizations, updateOrganization } from "@/lib/server/people/organizations";
import { makePerson } from "./calendar-fixtures";

type Person = Awaited<ReturnType<typeof makePerson>>;
const add = async (user: Person, name: string, emailAddress: string, more: Record<string, unknown> = {}) => {
  const result = await createContact(user.id, contactCreateSchema.parse({ name, emailAddress, ...more }));
  if (!result.ok) throw new Error(result.message);
  return result.contactId;
};
const get = (id: string) => prisma.contact.findUniqueOrThrow({ where: { id }, include: { identities: true, affiliations: { include: { organization: true } }, tagAssignments: true, contactNotes: true, followUps: true } });
const op = async (user: Person, id: string, input: Parameters<typeof applyRelationOp>[2]) => applyRelationOp(user.id, await get(id), input);
const seen = (email: string, name: string, day: string) => ({ email, name, role: "from", sentAt: new Date(`${day}T10:00:00Z`) });

describe("addresses", () => {
  let ann: Person;
  beforeAll(async () => void (ann = await makePerson("Ann")));

  it("belong to one contact, main or listed", async () => {
    const maya = await add(ann, "Maya Chen", "Maya@North.test", { phone: "020 7946 0000" });
    const omar = await add(ann, "Omar Diaz", "omar@south.test");
    expect(await op(ann, maya, { op: "add-identity", kind: "email", value: "maya@home.test", label: "personal" })).toEqual({ ok: true });
    // Taken as a listed address, as a main address, and by phone.
    expect(await op(ann, omar, { op: "add-identity", kind: "email", value: "MAYA@home.test", label: "work" })).toMatchObject({ code: "conflict", contactId: maya });
    expect(await op(ann, omar, { op: "add-identity", kind: "email", value: "maya@north.test", label: "work" })).toMatchObject({ code: "conflict", contactId: maya });
    expect(await op(ann, omar, { op: "add-identity", kind: "phone", value: "+0", label: "work" })).toMatchObject({ code: "invalid" });
    expect(await op(ann, omar, { op: "add-identity", kind: "phone", value: "020-7946-0000", label: "work" })).toMatchObject({ code: "conflict" });
    expect(await updateContact(ann.id, omar, { emailAddress: "maya@home.test" })).toMatchObject({ code: "conflict", contactId: maya });
    expect(await createContact(ann.id, contactCreateSchema.parse({ name: "X", emailAddress: "maya@home.test" }))).toMatchObject({ code: "conflict", contactId: maya });
  });

  it("keep the old address when the main one changes", async () => {
    const id = await add(ann, "Lea Roth", "lea@old.test");
    expect(await updateContact(ann.id, id, { emailAddress: "lea@new.test" })).toEqual({ ok: true });
    const lea = await get(id);
    expect(lea.emailAddress).toBe("lea@new.test");
    expect(lea.identities.map((item) => [item.value, item.isPrimary]).sort()).toEqual([["lea@new.test", true], ["lea@old.test", false]]);
    expect(await op(ann, id, { op: "remove-identity", identityId: lea.identities.find((item) => item.isPrimary)!.id })).toMatchObject({ code: "invalid" });
  });

  it("recognize mail from a second address and never rename anybody", async () => {
    const id = await add(ann, "Ines Vale", "ines@work.test");
    await op(ann, id, { op: "add-identity", kind: "email", value: "ines@home.test", label: "personal" });
    const before = await prisma.contact.count({ where: { userId: ann.id } });
    await upsertContactsFromSightings(ann.id, ann.email, [seen("ines@home.test", "I. V.", "2026-11-02"), seen("new@else.test", "New One", "2026-11-01")]);
    expect(await prisma.contact.count({ where: { userId: ann.id } })).toBe(before + 1);
    expect(await get(id)).toMatchObject({ name: "Ines Vale", lastInteractionAt: new Date("2026-11-02T10:00:00Z") });
    // Older mail arriving later doesn't move the date back.
    await upsertContactsFromSightings(ann.id, ann.email, [seen("ines@work.test", "", "2026-10-01")]);
    expect((await get(id)).lastInteractionAt).toEqual(new Date("2026-11-02T10:00:00Z"));
  });

  it("sync without moving an address between contacts", async () => {
    await syncContactIdentities(ann.id);
    const rows = await prisma.contactIdentity.findMany({ where: { userId: ann.id, kind: "email" }, include: { contact: true } });
    expect(rows.find((row) => row.value === "ines@home.test")!.contact.name).toBe("Ines Vale");
    expect(rows.find((row) => row.value === "new@else.test")).toMatchObject({ isPrimary: true });
  });
});

describe("roles and organizations", () => {
  it("keep former roles, one main role, and follow a rename", async () => {
    const user = await makePerson("Bo");
    const id = await add(user, "Kim Lee", "kim@a.test", { organization: "Acme", title: "Buyer" });
    await op(user, id, { op: "add-affiliation", organizationName: "Borealis", title: "Director", startDate: null, endDate: null, isPrimary: true });
    let kim = await get(id);
    expect(kim.organization).toBe("Borealis");
    expect(kim.affiliations.filter((role) => role.isPrimary)).toHaveLength(1);
    const acme = kim.affiliations.find((role) => role.organization.name === "Acme")!;
    await op(user, id, { op: "update-affiliation", affiliationId: acme.id, title: "Buyer", startDate: null, endDate: "2025-01-01T00:00:00.000Z", isPrimary: true });
    kim = await get(id);
    expect(kim.organization).toBe("Borealis"); // an ended role can't be the main one
    const borealis = kim.affiliations.find((role) => role.organization.name === "Borealis")!.organizationId;
    expect(await updateOrganization(user.id, borealis, { name: "ACME" })).toMatchObject({ code: "conflict" });
    expect(await updateOrganization(user.id, borealis, { name: "Borealis Group" })).toEqual({ ok: true });
    expect((await get(id)).organization).toBe("Borealis Group");
    expect((await listOrganizations(user.id)).organizations.map((item) => [item.name, item.current, item.former])).toEqual([["Acme", 0, 1], ["Borealis Group", 1, 0]]);
    expect(await deleteOrganization(user.id, borealis)).toEqual({ ok: true });
    expect(await get(id)).toMatchObject({ name: "Kim Lee", organization: null });
  });

  it("refuse other people's records", async () => {
    const [mine, theirs] = await Promise.all([makePerson("Cy"), makePerson("Di")]);
    const created = await createOrganization(theirs.id, { name: "Secret Ltd" });
    const id = created.ok ? created.organizationId : "";
    expect(await updateOrganization(mine.id, id, { name: "Mine" })).toMatchObject({ code: "not-found" });
    expect(await deleteOrganization(mine.id, id)).toMatchObject({ code: "not-found" });
    expect(await prisma.contactOrganization.count({ where: { id, name: "Secret Ltd" } })).toBe(1);
  });
});
