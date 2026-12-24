/** vCards and address books: read on request, checked before saving, forgotten on disconnecting. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string } }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session.user }));

import { GET as callbackRoute } from "@/app/api/people/address-books/[provider]/callback/route";
import { GET as booksRoute, POST as booksWrite } from "@/app/api/people/address-books/route";
import { POST as importRoute } from "@/app/api/people/import/route";
import { prisma } from "@/lib/server/db";
import { fromGoogle, fromGraph } from "@/lib/server/people/address-books";
import { cardsToCsv, commitImport, guessMapping, parsePeople } from "@/lib/server/people/import-export";
import { parseVCards, writeVCards } from "@/lib/server/people/vcard";
import { person, type Person } from "./communicate-fixtures";

const post = (body: object) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });
const json = async (response: Response) => (await response.json()) as Record<string, never> & { ok: boolean; [key: string]: unknown };
afterEach(() => vi.unstubAllGlobals());

describe("vCard", () => {
  it("reads what phones and address books write", () => {
    const text = [
      "BEGIN:VCARD", "VERSION:3.0", "FN:Ada Lovelace", "N:Lovelace;Ada;;;", "item1.EMAIL;type=INTERNET;type=pref:ada@engine.test", "EMAIL;TYPE=HOME:ada@home.test", "ORG:Analytical\\, Ltd;Research", "TITLE:Mathema", " tician",
      "TEL;TYPE=CELL:+44 20 7000 0000", "ADR;TYPE=WORK:;;1 Street;London;;N1;UK", "URL:https://engine.test", "CATEGORIES:Friends,Math\\,s", "END:VCARD",
      "BEGIN:VCARD", "VERSION:2.1", "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Zo=C3=AB;=C3=89mile;;;", "EMAIL;INTERNET:emile@zoe.test", "NOTE;ENCODING=QUOTED-PRINTABLE:long=", "er line", "END:VCARD",
      "BEGIN:VCARD", "VERSION:4.0", "FN:No Address", "END:VCARD",
    ].join("\r\n");
    const [ada, emile, none] = parseVCards(text);
    expect(ada).toEqual({ name: "Ada Lovelace", emails: ["ada@engine.test", "ada@home.test"], title: "Mathematician", organization: "Analytical, Ltd", phone: "+44 20 7000 0000", location: "London, UK", website: "https://engine.test", tags: ["Friends", "Math,s"] });
    expect(emile).toMatchObject({ name: "Émile Zoë", emails: ["emile@zoe.test"] });
    expect(none).toMatchObject({ name: "No Address", emails: [] });
  });

  it("survives writing and reading back", () => {
    const people = [{ name: "José; Núñez, Jr", emails: ["jose@a.test", "j@b.test"], title: "Head of \\ things", organization: "A, B; C", phone: "+34 600", location: "Madrid, Spain", website: "https://a.test", tags: ["x", "y"] }, { name: "陳大文".repeat(20), emails: ["chan@a.test"], title: "", organization: "", phone: "", location: "", website: "", tags: [] }];
    const text = writeVCards(people);
    expect(text.split("\r\n").every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
    expect(parseVCards(text)).toEqual(people);
  });
});

describe("providers' contacts", () => {
  it("become the same rows", () => {
    expect(fromGoogle({ names: [{ displayName: "Bo" }], emailAddresses: [{ value: "b@x.test" }, { value: "bo@x.test", metadata: { primary: true } }], organizations: [{ name: "Old" }, { name: "New", title: "CTO", current: true }], addresses: [{ city: "Oslo", country: "Norway" }] })).toMatchObject({ name: "Bo", emails: ["bo@x.test", "b@x.test"], organization: "New", title: "CTO", location: "Oslo, Norway" });
    expect(fromGraph({ displayName: "Cy", emailAddresses: [{ address: "cy@x.test" }], mobilePhone: "123", businessPhones: [], companyName: "X", categories: ["Key"] })).toMatchObject({ name: "Cy", emails: ["cy@x.test"], phone: "123", organization: "X", tags: ["Key"] });
    expect(fromGraph({})).toMatchObject({ name: "", emails: [] });
  });
});

describe("importing", () => {
  let user: Person;
  beforeAll(async () => {
    user = await person("Ines Importer");
  });

  it("recognizes a person by any address, and keeps the others", async () => {
    const row = { name: "Kim Lee", emails: ["kim@work.test", "kim@home.test"], title: "Buyer", organization: "Acme", phone: "", location: "", website: "acme.test", tags: [] };
    const read = (person: typeof row) => {
      const [headers, ...rows] = parsePeople(cardsToCsv([person]));
      return { mapping: guessMapping(headers!), rows };
    };
    const first = read(row);
    expect(await commitImport(user.id, user.email, first.rows, first.mapping, "fill", "google-contacts")).toMatchObject({ created: 1, skipped: 0 });
    const kim = await prisma.contact.findFirstOrThrow({ where: { userId: user.id, emailAddress: "kim@work.test" }, include: { identities: { orderBy: { value: "asc" } } } });
    expect(kim).toMatchObject({ source: "google-contacts", website: "https://acme.test" });
    expect(kim.identities.map((item) => item.value)).toEqual(["kim@home.test", "kim@work.test"]);
    const again = read({ ...row, name: "Kimberly Lee", emails: ["new@kim.test", "kim@home.test"], phone: "+1 555 123" });
    expect(await commitImport(user.id, user.email, again.rows, again.mapping, "fill", "vcard")).toMatchObject({ created: 0, updated: 1 });
    const after = await prisma.contact.findUniqueOrThrow({ where: { id: kim.id }, include: { identities: true } });
    expect(after).toMatchObject({ name: "Kim Lee", phone: "+1 555 123", emailAddress: "kim@work.test" });
    expect(after.identities.map((item) => item.value)).toContain("new@kim.test");
    expect(await prisma.contact.count({ where: { userId: user.id } })).toBe(1);
  });

  it("takes a vCard through the same check, and saves only on request", async () => {
    session.user = user;
    const csv = "BEGIN:VCARD\nVERSION:3.0\nFN:Vic Card\nEMAIL:vic@card.test\nEND:VCARD\n";
    const read = await json(await importRoute(post({ action: "read", csv })));
    expect(read).toMatchObject({ ok: true, total: 1 });
    const plan = await json(await importRoute(post({ action: "plan", csv, mapping: read.mapping })));
    expect(plan.rows).toMatchObject([{ name: "Vic Card", outcome: "new" }]);
    expect(await prisma.contact.count({ where: { userId: user.id, name: "Vic Card" } })).toBe(0);
    await importRoute(post({ action: "commit", csv, mapping: read.mapping, source: "vcard" }));
    expect(await prisma.contact.count({ where: { userId: user.id, name: "Vic Card", source: "vcard" } })).toBe(1);
  });
});

describe("a connected address book", () => {
  const configure = () => {
    vi.stubEnv("APP_URL", "http://localhost:3000");
    vi.stubEnv("GOOGLE_CONTACTS_CLIENT_ID", "test-client");
    vi.stubEnv("GOOGLE_CONTACTS_CLIENT_SECRET", "test-secret-value");
  };

  it("says honestly when the server isn't set up", async () => {
    for (const name of ["GOOGLE_CONTACTS", "GMAIL"]) vi.stubEnv(`${name}_CLIENT_ID`, "");
    session.user = await person("Nora Notset");
    expect(((await json(await booksRoute())).books as unknown as { available: boolean }[])[0]!.available).toBe(false);
    expect((await booksWrite(post({ action: "connect", provider: "google-contacts" }))).status).toBe(503);
    vi.unstubAllEnvs();
  });

  it("connects, reads for the preview, renews access and disconnects", async () => {
    configure();
    const user = await person("Gil Google");
    session.user = user;
    const started = await json(await booksWrite(post({ action: "connect", provider: "google-contacts" })));
    const consent = new URL(String(started.url));
    expect(consent.searchParams.get("scope")).toBe("openid email profile https://www.googleapis.com/auth/contacts.readonly");
    expect(consent.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/people/address-books/google/callback");
    expect(JSON.stringify(started)).not.toContain("test-secret-value");
    const state = consent.searchParams.get("state")!;

    const calls: string[] = [];
    let valid = "token-1";
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      const bearer = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "");
      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        const renewed = String(init?.body).includes("refresh_token=");
        if (renewed) valid = "token-2";
        return Response.json({ access_token: valid, ...(renewed ? {} : { refresh_token: "refresh-1" }), expires_in: 3600, scope: "openid https://www.googleapis.com/auth/contacts.readonly" });
      }
      if (url.includes("userinfo")) return Response.json({ sub: `g-${user.id}`, email: "gil@gmail.test", name: "Gil" });
      if (url.includes("people.googleapis.com")) {
        if (bearer !== `Bearer ${valid}`) return new Response("", { status: 401 });
        return Response.json(url.includes("pageToken") ? { connections: [{ names: [{ displayName: "Second" }], emailAddresses: [{ value: "second@x.test" }] }] } : { connections: [{ names: [{ displayName: "First" }], emailAddresses: [{ value: "first@x.test" }] }], nextPageToken: "p2" });
      }
      return Response.json({});
    });
    const params = { params: Promise.resolve({ provider: "google" }) };
    const back = (value: string) => callbackRoute(new Request(`http://localhost/cb?state=${value}&code=c`), params);
    // Somebody else can't finish it.
    session.user = await person("Mal Lory");
    expect((await back(state)).headers.get("location")).toContain("connection=expired");
    session.user = user;
    expect((await back(state)).headers.get("location")).toContain("connection=connected");
    expect((await back(state)).headers.get("location")).toContain("connection=expired");
    expect(await prisma.contact.count({ where: { userId: user.id } })).toBe(0);
    const row = await prisma.contactConnection.findFirstOrThrow({ where: { userId: user.id } });
    expect(`${row.accessTokenCipher}${row.refreshTokenCipher}`).not.toMatch(/token-1|refresh-1/);

    // The first token stopped working: it is renewed once and the reading goes on.
    valid = "something-else";
    const read = await json(await booksWrite(post({ action: "read", provider: "google-contacts" })));
    expect(read).toMatchObject({ ok: true, total: 2, more: false });
    expect(String(read.csv)).toContain("second@x.test");
    expect(JSON.stringify(read)).not.toMatch(/token-|refresh-/);
    expect(await prisma.contact.count({ where: { userId: user.id } })).toBe(0);

    await booksWrite(post({ action: "disconnect", provider: "google-contacts" }));
    expect(await prisma.contactConnection.count({ where: { userId: user.id } })).toBe(0);
    expect(calls.some((url) => url.includes("/revoke"))).toBe(true);
    expect((await booksWrite(post({ action: "read", provider: "google-contacts" }))).status).toBe(404);
    vi.unstubAllEnvs();
  });
});
