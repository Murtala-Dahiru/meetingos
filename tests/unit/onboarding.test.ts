/** What the setup of an account saves, against real Postgres (throwaway schema). */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { loadOnboarding, onboardingSchema, saveOnboarding } from "@/lib/server/onboarding";
import { acceptInvitation, createInvitation, createOrganization, invitationsFor, revokeInvitation } from "@/lib/server/orgs/service";
import { ensurePersonalOrganization } from "@/lib/server/tenant";

const tag = randomBytes(3).toString("hex");
const ids: string[] = [];
async function person(key: string, verified = true) {
  const user = await prisma.user.create({ data: { email: `${key}-${tag}@setup.test`, name: `${key} Tester`, emailVerifiedAt: verified ? new Date() : null } });
  await ensurePersonalOrganization(user.id);
  ids.push(user.id);
  return { id: user.id, email: user.email, name: user.name, emailVerifiedAt: user.emailVerifiedAt };
}
type Person = Awaited<ReturnType<typeof person>>;
let host: Person, guest: Person, other: Person, unverified: Person;
let org = "";

beforeAll(async () => {
  [host, guest, other, unverified] = await Promise.all([person("host"), person("guest"), person("other"), person("unverified", false)]);
  const made = await createOrganization(host.id, `Setup ${tag}`);
  if (!made.ok) throw new Error(made.message);
  org = made.data.id;
});
afterAll(async () => {
  await prisma.organization.deleteMany({ where: { createdById: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("profile and preferences", () => {
  it("are saved to the account and read back", async () => {
    expect(await saveOnboarding(host, { step: "profile", name: "Hana Osei", title: "Designer", handle: `hana.${tag}`, timeZone: "Africa/Accra" })).toEqual({ ok: true });
    expect(await saveOnboarding(host, { step: "preferences", hours: { days: [1, 2, 4], start: 480, end: 960 }, followUpReminders: false })).toEqual({ ok: true });
    const renamed = await prisma.user.findUniqueOrThrow({ where: { id: host.id } });
    expect(await loadOnboarding({ ...host, name: renamed.name })).toMatchObject({ name: "Hana Osei", title: "Designer", handle: `hana.${tag}`, timeZone: "Africa/Accra", hours: { days: [1, 2, 4], start: 480, end: 960 }, followUpReminders: false });
  });
  it("tell when a username is taken", async () => {
    expect(await saveOnboarding(other, { step: "profile", name: "Other", title: "", handle: `hana.${tag}`, timeZone: "UTC" })).toMatchObject({ ok: false, code: "conflict" });
  });
  it("are accepted for every step, as the wizard sends them", () => {
    const steps = [
      { step: "profile", name: "Hana Osei", title: "", handle: "hana", timeZone: "UTC" },
      { step: "workspace", choice: "keep" },
      { step: "workspace", choice: "create", name: "Osei Studio" },
      { step: "workspace", choice: "join", invitationId: "abc" },
      { step: "preferences", hours: null, followUpReminders: true },
      { step: "later" },
    ];
    for (const step of steps) expect(onboardingSchema.safeParse(step)).toMatchObject({ success: true, data: step });
  });
  it("refuse a day that ends before it starts, no days, and unknown zones", () => {
    const base = { step: "preferences", followUpReminders: true };
    expect(onboardingSchema.safeParse({ ...base, hours: { days: [1], start: 900, end: 600 } }).success).toBe(false);
    expect(onboardingSchema.safeParse({ ...base, hours: { days: [], start: 540, end: 600 } }).success).toBe(false);
    expect(onboardingSchema.safeParse({ step: "profile", name: "Ab", title: "", handle: "abc", timeZone: "Mars/Base" }).success).toBe(false);
  });
});

describe("workspace", () => {
  it("makes an organization once, however often it is asked", async () => {
    const ask = () => saveOnboarding(other, { step: "workspace", choice: "create", name: `Again ${tag}` });
    const first = await ask();
    expect(first).toMatchObject({ ok: true });
    expect(await ask()).toEqual(first);
    expect(await prisma.organization.count({ where: { createdById: other.id, personal: false } })).toBe(1);
  });
  it("lists invitations for the confirmed address only, and joins with the invited role", async () => {
    const invited = await createInvitation(host.id, org, guest.email, "admin");
    await createInvitation(host.id, org, unverified.email, "member");
    if (!invited.ok) throw new Error(invited.message);
    const id = invited.data.invitation.id;
    expect(await invitationsFor(guest)).toEqual([{ id, organizationName: `Setup ${tag}`, role: "admin" }]);
    expect(await invitationsFor(unverified)).toEqual([]);
    // Knowing the id is not enough.
    expect(await saveOnboarding(other, { step: "workspace", choice: "join", invitationId: id })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await saveOnboarding(guest, { step: "workspace", choice: "join", invitationId: id })).toEqual({ ok: true, organizationId: org });
    expect((await prisma.membership.findUniqueOrThrow({ where: { userId_organizationId: { userId: guest.id, organizationId: org } } })).role).toBe("admin");
    // Used once, by link or by id.
    expect(await acceptInvitation(guest, invited.data.token)).toMatchObject({ ok: false, code: "expired" });
    expect(await invitationsFor(guest)).toEqual([]);
  });
  it("doesn't join with a withdrawn invitation", async () => {
    const invited = await createInvitation(host.id, org, other.email, "member");
    if (!invited.ok) throw new Error(invited.message);
    await revokeInvitation(host.id, org, invited.data.invitation.id);
    expect(await saveOnboarding(other, { step: "workspace", choice: "join", invitationId: invited.data.invitation.id })).toMatchObject({ ok: false, code: "expired" });
  });
});
