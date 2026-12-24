/**
 * One identity per person, and only for those who may see it. Acme and Rival
 * are separate organizations; Zoe is outside both.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string } }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session.user, getSessionClaims: async () => (session.user ? { sub: session.user.id } : null) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

import { GET as cardRoute } from "@/app/api/people/card/route";
import type { PersonCard } from "@/lib/people/identity";
import { prisma } from "@/lib/server/db";
import { updateContact } from "@/lib/server/people/contacts";
import { executeMerge, findDuplicateSuggestions, revertMerge } from "@/lib/server/people/duplicates";
import { inviteToConnect, withdrawInvitation } from "@/lib/server/people/invitations";
import { linkByAddress, setLink } from "@/lib/server/people/links";
import { saveNote } from "@/lib/server/people/notes";
import { loadPerson, personCard } from "@/lib/server/people/person";
import { getOwnProfile, profilesOf, saveOwnProfile } from "@/lib/server/people/profiles";
import { possibleAccounts, searchPeople } from "@/lib/server/people/search";
import { setShare } from "@/lib/server/people/shares";
import { person, world, type Person } from "./communicate-fixtures";

type World = Awaited<ReturnType<typeof world>>;
let w: World;
let zoe: Person;

const contact = async (owner: Person, name: string, email: string, more: object = {}) =>
  (await prisma.contact.create({ data: { userId: owner.id, name, emailAddress: email.toLowerCase(), source: "manual", identities: { create: { userId: owner.id, kind: "email", value: email.toLowerCase(), isPrimary: true } }, ...more }, select: { id: true } })).id;
const ok = <T extends { ok: boolean }>(result: T) => {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
};
const get = (path: string) => new Request(`http://localhost${path}`);
const cardAs = async (user: Person, ref: string) => {
  session.user = user;
  const response = await cardRoute(get(`/api/people/card?ref=${encodeURIComponent(ref)}`));
  return { status: response.status, body: (await response.json()) as { data?: PersonCard; message?: string } };
};
const handleOf = async (user: Person) => (await profilesOf([user.id])).get(user.id)!.handle;

beforeAll(async () => {
  process.env.APP_URL = "http://localhost:3000";
  w = await world();
  zoe = await person("Zoe Outside");
  await profilesOf([w.olga, w.ben, w.cara, w.dan, w.gina, zoe].map((item) => item.id));
});

describe("the card", () => {
  it("shows a colleague by account, username and address as one person", async () => {
    ok(await saveOwnProfile(w.ben, { headline: "Builds bridges", title: "Engineer", phone: "+44 20 7000 0000", phoneAudience: "connections" }));
    const handle = await handleOf(w.ben);
    const cards = await Promise.all([`u_${w.ben.id}`, `@${handle}`, w.ben.email].map((ref) => personCard(w.olga, ref)));
    for (const card of cards) expect(card).toMatchObject({ ref: `@${handle}`, kind: "account", name: "Ben Member", relation: "colleague", verified: true, headline: "Builds bridges", email: w.ben.email });
    expect(cards[0]!.sharedOrgs.map((item) => item.id)).toEqual([w.acme.id]);
    // The phone number is for connections only.
    expect(cards[0]!.phone).toBeNull();
    expect(cards[0]!.can).toMatchObject({ chat: { organizationId: w.acme.id }, addContact: true, connect: true });
    expect(handle).not.toContain(w.ben.email.split("@")[0]!);
  });

  it("answers the same for an unknown account, a wrong id and somebody else's contact", async () => {
    const theirs = await contact(w.dan, "Private Client", "client@private.test");
    for (const ref of [`u_${w.dan.id}`, `@${await handleOf(w.dan)}`, "u_00000000-0000-0000-0000-000000000000", "@nobody.here", theirs, `s_${theirs}`]) {
      const { status, body } = await cardAs(w.olga, ref);
      expect([ref, status, body.message]).toEqual([ref, 404, "This profile isn't available to you."]);
    }
    session.user = null;
    expect((await cardRoute(get("/api/people/card?ref=x"))).status).toBe(401);
  });

  it("never says that an unknown address has an account", async () => {
    const [real, none] = await Promise.all([personCard(w.olga, w.dan.email, "Dan"), personCard(w.olga, "no-account@example.test", "Dan")]);
    // Apart from the address that was asked for, the two answers are the same.
    expect(JSON.stringify(real).replaceAll(w.dan.email, "")).toBe(JSON.stringify(none).replaceAll("no-account@example.test", ""));
    expect(real).toMatchObject({ kind: "unknown", handle: null, verified: false, userId: null });
  });

  it("is found by exact username or address once the person allows it", async () => {
    const quinn = await person("Quinn Findable");
    ok(await saveOwnProfile(quinn, { discoverable: true, handle: `quinn-${quinn.id.slice(0, 6)}`, bio: "Private words", headline: "Hello" }));
    expect(await personCard(w.olga, quinn.email)).toMatchObject({ kind: "account", relation: "found", headline: null, bio: null, userId: null });
    expect((await searchPeople(w.olga, `@quinn-${quinn.id.slice(0, 6)}`)).map((hit) => hit.kind)).toEqual(["found"]);
    // Not by a part of it, or by name.
    expect(await searchPeople(w.olga, "Quinn")).toEqual([]);
    ok(await saveOwnProfile(quinn, { aboutAudience: "public" }));
    expect(await personCard(w.olga, quinn.email)).toMatchObject({ headline: "Hello" });
  });

  it("putting somebody into the address book opens nothing", async () => {
    const id = await contact(w.olga, "Dan from Rival", w.dan.email);
    ok(await saveOwnProfile(w.dan, { headline: "Secret plans", phone: "+1 555 0000000" }));
    const card = await personCard(w.olga, id);
    expect(card).toMatchObject({ kind: "contact", handle: null, headline: null, phone: null, relation: null, verified: false });
    expect(await prisma.contactLink.count({ where: { contactId: id } })).toBe(0);
    expect((await loadPerson(w.olga, id))!.accountId).toBeNull();
  });

  it("hides the address of somebody only met in a conversation, and doesn't confirm it", async () => {
    const [viewer, other] = await Promise.all([person("Vera Guest"), w.cara]);
    await prisma.chatGuest.create({ data: { organizationId: w.acme.id, userId: viewer.id } });
    const channel = await prisma.chatConversation.create({ data: { organizationId: w.acme.id, kind: "group", visibility: "private", members: { create: [{ userId: other.id }, { userId: viewer.id, kind: "guest" }] } } });
    const seen = await personCard(viewer, `u_${other.id}`);
    expect(seen).toMatchObject({ kind: "account", relation: "conversation", email: null, title: null, can: { email: null, addContact: false, connect: true } });
    expect(await personCard(viewer, other.email)).toMatchObject({ kind: "unknown" });
    const known = await contact(viewer, "Cara", other.email);
    expect((await personCard(viewer, `u_${other.id}`))!.contact).toBeNull();
    expect((await personCard(viewer, known))!.kind).toBe("contact");
    // The organization invited the guest by address, so its members see it.
    expect(await personCard(other, `u_${viewer.id}`)).toMatchObject({ email: viewer.email });
    // An invitation by account doesn't give the address away either.
    const sent = ok(await inviteToConnect(viewer, `u_${other.id}`, { message: "", send: false }));
    expect(sent).toMatchObject({ link: null, invitation: { email: null, name: "Cara Member" } });
    ok(await withdrawInvitation(viewer, sent.invitation.id));
    await prisma.chatConversation.delete({ where: { id: channel.id } });
  });
});

describe("usernames", () => {
  it("are unique, checked and changeable", async () => {
    const [one, two] = await Promise.all([person("Émile Zola"), person("Émile Zola")]);
    const handles = [await handleOf(one), await handleOf(two)];
    expect(new Set(handles).size).toBe(2);
    expect(handles[0]).toMatch(/^emile\.zola/);
    expect(await saveOwnProfile(two, { handle: handles[0]!.toUpperCase() })).toMatchObject({ code: "conflict" });
    expect(await saveOwnProfile(two, { handle: "admin" })).toMatchObject({ code: "invalid" });
    expect(await saveOwnProfile(two, { handle: "a b" })).toMatchObject({ code: "invalid" });
    ok(await saveOwnProfile(two, { handle: `@Emile_${two.id.slice(0, 4)}`, name: "Emile Z." }));
    expect(await getOwnProfile({ ...two, name: "Emile Z." })).toMatchObject({ handle: `emile_${two.id.slice(0, 4)}` });
  });
});

describe("links between contacts and accounts", () => {
  it("are made by address, survive edits, and a decline is respected", async () => {
    const id = await contact(w.ben, "Cara M", w.cara.email);
    expect(await linkByAddress(w.ben.id)).toBe(1);
    expect(await personCard(w.ben, `u_${w.cara.id}`)).toMatchObject({ ref: id, kind: "account", name: "Cara Member", contact: { id, name: "Cara M" } });
    ok(await updateContact(w.ben.id, id, { emailAddress: "cara.new@else.test" }));
    expect(await personCard(w.ben, id)).toMatchObject({ handle: await handleOf(w.cara) });
    ok(await setLink(w.ben.id, id, w.cara.id, false));
    expect((await personCard(w.ben, id))!.handle).toBeNull();
    expect((await personCard(w.ben, `u_${w.cara.id}`))!.contact).toBeNull();
    expect(await linkByAddress(w.ben.id)).toBe(0);
  });

  it("a shared name is only a question", async () => {
    const id = await contact(w.cara, "Ben Member", "ben@another-company.test");
    expect((await personCard(w.cara, id))!.kind).toBe("contact");
    expect((await possibleAccounts(w.cara)).map((item) => [item.contact.id, item.account.userId])).toEqual([[id, w.ben.id]]);
    ok(await setLink(w.cara.id, id, w.ben.id, true));
    expect(await personCard(w.cara, `u_${w.ben.id}`)).toMatchObject({ contact: { id } });
    expect(await possibleAccounts(w.cara)).toEqual([]);
  });

  it("can't be made to strangers, nor by strangers", async () => {
    const id = await contact(w.cara, "Dan", "dan@unknown.test");
    expect(await setLink(w.cara.id, id, w.dan.id, true)).toMatchObject({ code: "not-found" });
    expect(await setLink(w.ben.id, id, w.cara.id, true)).toMatchObject({ code: "not-found" });
    await expect(prisma.contactLink.create({ data: { ownerId: w.ben.id, contactId: id, personId: w.olga.id } })).rejects.toThrow(/tenant_violation/);
  });

  it("merging keeps history, link, shares and invitations, and undo gives them back", async () => {
    const owner = await person("Mia Merger", w.acme.id);
    const kept = await contact(owner, "Ben Private", "ben@home.test");
    const other = await contact(owner, "Ben Work", w.ben.email);
    ok(await setShare(owner.id, other, w.acme.id, true));
    await personCard(owner, other);
    ok(await saveNote(owner.id, other, { noteId: null, body: "Likes tea", baseUpdatedAt: null }));
    const merge = ok(await executeMerge(owner.id, kept, other));
    expect(await personCard(owner, `u_${w.ben.id}`)).toMatchObject({ ref: kept, contact: { id: kept } });
    expect(await prisma.contactShare.count({ where: { contactId: kept } })).toBe(1);
    expect(await prisma.contactNote.count({ where: { contactId: kept } })).toBe(1);
    // An old link to the merged one leads to the one that was kept.
    expect((await personCard(owner, other))!.ref).toBe(kept);
    ok(await revertMerge(owner.id, merge.mergeId));
    expect(await personCard(owner, `u_${w.ben.id}`)).toMatchObject({ ref: other });
    expect(await prisma.contactShare.count({ where: { contactId: other } })).toBe(1);
  });

  it("two contacts of one account are suggested as duplicates, two accounts are refused", async () => {
    const owner = await person("Nia Pairs", w.acme.id);
    const [a, b] = [await contact(owner, "Olga", w.olga.email), await contact(owner, "Boss", "boss@home.test")];
    await prisma.personIdentity.create({ data: { userId: w.olga.id, value: "boss@home.test", provider: "gmail", accountId: "x", matchable: true } });
    const found = await findDuplicateSuggestions(owner.id);
    expect(found.map((item) => [item.basis, new Set([item.a.id, item.b.id])])).toEqual([["account", new Set([a, b])]]);
    const c = await contact(owner, "Cara", w.cara.email);
    await linkByAddress(owner.id);
    expect(await executeMerge(owner.id, a, c)).toMatchObject({ code: "conflict" });
  });
});
