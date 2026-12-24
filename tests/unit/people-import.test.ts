/** CSV import and export, and follow-up reminders. */
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { confirmFollowUp } from "@/lib/server/inbox/operations";
import { applyRelationOp, createContact } from "@/lib/server/people/contacts";
import { listDirectory } from "@/lib/server/people/directory";
import { createContactFollowUp, deliverDueFollowUps, updateFollowUp } from "@/lib/server/people/followups";
import { commitImport, exportContactsCsv, guessMapping, parseCsv, planImport } from "@/lib/server/people/import-export";
import { contactCreateSchema, followUpCreateSchema, readFieldSources } from "@/lib/server/people/model";
import { makePerson } from "./calendar-fixtures";

type Person = Awaited<ReturnType<typeof makePerson>>;
const add = async (user: Person, name: string, emailAddress: string, more: Record<string, unknown> = {}) => {
  const result = await createContact(user.id, contactCreateSchema.parse({ name, emailAddress, ...more }));
  if (!result.ok) throw new Error(result.message);
  return result.contactId;
};
const get = (id: string) => prisma.contact.findUniqueOrThrow({ where: { id }, include: { identities: true, affiliations: { include: { organization: true } }, tagAssignments: true, contactNotes: true, followUps: true } });
const op = async (user: Person, id: string, input: Parameters<typeof applyRelationOp>[2]) => applyRelationOp(user.id, await get(id), input);

describe("import and export", () => {
  it("plans, asks before replacing, matches second addresses and exports safely", async () => {
    const user = await makePerson("Fay");
    const nora = await add(user, "Nora Quist", "nora@q.test", { title: "Partner" });
    await op(user, nora, { op: "add-identity", kind: "email", value: "nora@second.test", label: "work" });
    const [headers, ...rows] = parseCsv(
      [
        "Name,Email,Title,Company,Tags",
        "Nora Q,nora@second.test,Managing Partner,Quist & Co,client",
        "=cmd(),evil@x.test,,,",
        "Pia Holm,pia@x.test,Engineer,Quist & Co,client;friend",
        "Pia Again,PIA@x.test,,,",
        "No Mail,,,,",
        "Broken,not-an-address,,,",
        `Me,${user.email},,,`,
      ].join("\n"),
    );
    const mapping = guessMapping(headers!);
    const plan = (await planImport(user.id, user.email, rows, mapping)).map((item) => item.row);
    expect(plan.map((row) => row.outcome)).toEqual(["existing", "new", "new", "repeated", "invalid", "invalid", "invalid"]);
    expect(plan[0]).toMatchObject({ contactId: nora, fills: [{ field: "organization", value: "Quist & Co" }], conflicts: [{ field: "name" }, { field: "title", current: "Partner", incoming: "Managing Partner" }] });

    expect(await commitImport(user.id, user.email, rows, mapping, "fill")).toEqual({ created: 2, updated: 1, unchanged: 0, skipped: 4 });
    expect(await get(nora)).toMatchObject({ name: "Nora Quist", title: "Partner", organization: "Quist & Co" });
    expect(readFieldSources((await get(nora)).fieldSourcesJson)).toMatchObject({ title: { source: "manual" }, organization: { source: "import" } });
    // Once more changes nothing and doubles nobody.
    expect(await commitImport(user.id, user.email, rows, mapping, "fill")).toMatchObject({ created: 0, updated: 0 });
    await commitImport(user.id, user.email, rows, mapping, "replace");
    expect(await get(nora)).toMatchObject({ name: "Nora Q", title: "Managing Partner" });

    await prisma.contactNote.create({ data: { contactId: nora, authorId: user.id, body: "Zephyr secret" } });
    const csv = await exportContactsCsv(user.id);
    expect(csv).toContain("'=cmd()");
    expect(csv).toContain("nora@second.test");
    expect(csv).not.toContain("Zephyr");
    expect(await exportContactsCsv((await makePerson("Gil")).id)).not.toContain("nora");
  });

  it("handles a large file in one go", async () => {
    const user = await makePerson("Hal");
    const rows = Array.from({ length: 1000 }, (_, i) => [`Person ${i}`, `p${i}@bulk.test`, `Org ${i % 40}`]);
    expect(await commitImport(user.id, user.email, rows, { name: 0, email: 1, organization: 2 }, "fill")).toMatchObject({ created: 1000 });
    const page = await listDirectory(user, { sort: "name", page: 20 });
    expect([page.total, page.contacts.length]).toEqual([1000, 50]);
    const ids = new Set<string>();
    for (const number of [1, 2, 3]) for (const card of (await listDirectory(user, { page: number })).contacts) ids.add(card.id);
    expect(ids.size).toBe(150);
    expect((await listDirectory(user, { q: "person 999 org" })).contacts.map((card) => card.name)).toEqual(["Person 999"]);
  });
});

describe("follow-up reminders", () => {
  it("arrive once, again after a new time, and respect the preference", async () => {
    const user = await makePerson("Ivy");
    await prisma.schedulingPreference.update({ where: { userId: user.id }, data: { quietHoursEnabled: false } });
    const id = await add(user, "Jo Frost", "jo@f.test");
    const past = new Date(Date.now() - 60_000).toISOString();
    await createContactFollowUp(user.id, id, followUpCreateSchema.parse({ title: "Call back", dueAt: past }));
    await createContactFollowUp(user.id, id, followUpCreateSchema.parse({ title: "Later", dueAt: new Date(Date.now() + 9e8).toISOString() }));
    expect((await Promise.all([deliverDueFollowUps(user.id), deliverDueFollowUps(user.id)])).reduce((a, b) => a + b)).toBe(1);
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: user.id } });
    expect(note).toMatchObject({ kind: "follow-up", title: "Follow up: Call back", body: "Jo Frost", href: `/people/${id}?tab=commitments` });

    const row = await prisma.followUp.findFirstOrThrow({ where: { userId: user.id, title: "Call back" } });
    await updateFollowUp(user.id, row.id, { status: "snoozed", snoozedUntil: new Date(Date.now() - 1000) });
    expect(await deliverDueFollowUps(user.id)).toBe(1);
    expect((await prisma.followUp.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("open");

    await prisma.schedulingPreference.update({ where: { userId: user.id }, data: { followUpReminders: false } });
    await updateFollowUp(user.id, row.id, { dueAt: new Date(Date.now() - 1000) });
    expect(await deliverDueFollowUps(user.id)).toBe(0);
    expect(await updateFollowUp((await makePerson("Kai")).id, row.id, { status: "done" })).toMatchObject({ ok: false });
    expect(await confirmFollowUp(user.id, row.id)).toEqual({ ok: true });
  });
});
