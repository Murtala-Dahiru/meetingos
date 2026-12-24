/** Merging two records of one person, and undoing it. */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { upsertContactsFromSightings } from "@/lib/server/inbox/contacts";
import { applyRelationOp, createContact, updateContact } from "@/lib/server/people/contacts";
import { listDirectory } from "@/lib/server/people/directory";
import { dismissDuplicate, executeMerge, findDuplicateSuggestions, previewMerge, revertMerge } from "@/lib/server/people/duplicates";
import { createContactFollowUp } from "@/lib/server/people/followups";
import { contactCreateSchema, followUpCreateSchema } from "@/lib/server/people/model";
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

describe("merging", () => {
  let eve: Person;
  let keep = "";
  let drop = "";
  beforeAll(async () => {
    eve = await makePerson("Eve");
    keep = await add(eve, "Ravi Patel", "ravi@work.test", { title: "CFO", organization: "Orion" });
    drop = await add(eve, "Ravi Patel", "ravi@home.test", { title: "Advisor", phone: "+1 555 010 9999", organization: "Vega", note: "Prefers mornings" });
    await createContactFollowUp(eve.id, drop, followUpCreateSchema.parse({ title: "Send deck" }));
    await op(eve, keep, { op: "star", value: true });
  });

  it("is suggested, never done, and can be waved off", async () => {
    expect((await findDuplicateSuggestions(eve.id)).map((item) => item.basis)).toEqual(["name"]);
    const other = await makePerson("Mallory");
    expect(await dismissDuplicate(other.id, keep, drop)).toMatchObject({ code: "not-found" });
    expect(await previewMerge(other.id, keep, drop)).toMatchObject({ code: "not-found" });
    expect(await executeMerge(other.id, keep, drop)).toMatchObject({ code: "not-found" });
    await dismissDuplicate(eve.id, drop, keep);
    expect(await findDuplicateSuggestions(eve.id)).toEqual([]);
  });

  it("shows conflicts first, merges as chosen and can be undone", async () => {
    const preview = await previewMerge(eve.id, keep, drop);
    expect(preview.ok && preview.preview).toMatchObject({ notes: 1, followUps: 1, roles: ["Advisor, Vega"] });
    expect(preview.ok && preview.preview.fields.filter((field) => field.conflict).map((field) => field.field)).toEqual(["title"]);
    const [before, beforeDropped] = await Promise.all([get(keep), get(drop)]);

    // Two at once: one wins, the other is told.
    const both = await Promise.all([executeMerge(eve.id, keep, drop, { title: "survivor" }), executeMerge(eve.id, keep, drop)]);
    expect(both.filter((item) => item.ok)).toHaveLength(1);
    const done = both.find((item) => item.ok)!;
    const merged = await get(keep);
    expect(merged).toMatchObject({ title: "CFO", phone: "+1 555 010 9999", organization: "Orion", isStarred: true });
    expect(merged.identities.filter((item) => item.kind === "email" && item.isPrimary).map((item) => item.value)).toEqual(["ravi@work.test"]);
    expect(merged.affiliations.filter((item) => item.isPrimary)).toHaveLength(1);
    expect([merged.contactNotes.length, merged.followUps.length]).toEqual([1, 1]);
    expect((await listDirectory(eve, {})).contacts.map((item) => item.id)).toEqual([keep]);
    // Symbols are searched as typed, not as wildcards, and a merged entry can't slip back in.
    expect(await Promise.all(["%", "_", "ravi@"].map(async (q) => (await listDirectory(eve, { q })).total))).toEqual([0, 0, 1]);
    expect(await op(eve, drop, { op: "archive", value: false })).toMatchObject({ code: "conflict" });

    // Mail from the merged address reaches the person who was kept.
    await upsertContactsFromSightings(eve.id, eve.email, [seen("ravi@home.test", "Ravi", "2026-12-01")]);
    expect((await get(keep)).lastInteractionAt).toEqual(new Date("2026-12-01T10:00:00Z"));
    expect(await prisma.contact.count({ where: { userId: eve.id } })).toBe(2);

    await updateContact(eve.id, keep, { title: "COO" });
    expect(await revertMerge(eve.id, done.ok ? done.mergeId : "")).toMatchObject({ ok: true, contactId: drop });
    const [back, dropped] = await Promise.all([get(keep), get(drop)]);
    expect(back).toMatchObject({ title: "COO", phone: null, name: before.name });
    expect(dropped).toMatchObject({ mergedIntoId: null, archivedAt: null, phone: "+1 555 010 9999", organization: "Vega" });
    const shape = (row: Awaited<ReturnType<typeof get>>) => ({
      identities: row.identities.map((item) => [item.value, item.isPrimary]).sort(),
      roles: row.affiliations.map((item) => [item.organization.name, item.isPrimary]),
      notes: row.contactNotes.length,
      followUps: row.followUps.length,
    });
    expect(shape(dropped)).toEqual(shape(beforeDropped));
    expect(shape(back)).toEqual(shape(before));
    expect(await revertMerge(eve.id, done.ok ? done.mergeId : "")).toMatchObject({ code: "conflict" });
  });

  it("undoes a chain in order only", async () => {
    const third = await add(eve, "R. Patel", "rp@third.test");
    const first = await executeMerge(eve.id, keep, drop);
    const second = await executeMerge(eve.id, third, keep);
    expect((await get(drop)).mergedIntoId).toBe(third);
    expect(await revertMerge(eve.id, first.ok ? first.mergeId : "")).toMatchObject({ code: "conflict" });
    expect(await revertMerge(eve.id, second.ok ? second.mergeId : "")).toMatchObject({ ok: true });
    expect((await get(drop)).mergedIntoId).toBe(keep);
    expect(await revertMerge(eve.id, first.ok ? first.mergeId : "")).toMatchObject({ ok: true });
    expect((await get(drop)).identities.map((item) => item.value).sort()).toEqual(["+15550109999", "ravi@home.test"]);
  });
});
