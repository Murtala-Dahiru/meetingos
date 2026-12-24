/** People rules that need no database. */
import { isAutomatedSender } from "@/lib/server/inbox/contacts";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/server/db", () => ({ prisma: {} }));

import { organizationAt } from "@/lib/server/people/timeline";
import type { Subject } from "@/lib/server/people/access";
import { comparableName, pairDuplicates, pairKey } from "@/lib/server/people/duplicates";
import { csvCell, guessMapping, parseCsv } from "@/lib/server/people/import-export";
import { isValidEmail, normalizePhone, normalizeWebsite, organizationUpdateSchema } from "@/lib/server/people/model";
import { sanitizeNote } from "@/lib/server/people/notes";

describe("normalizing", () => {
  it("reduces phone numbers and refuses fragments", () => {
    expect(normalizePhone("+44 (0)20 7946-0000")).toBe("+4402079460000");
    expect(normalizePhone("ext 12")).toBe("");
  });
  it("accepts web addresses only", () => {
    expect(normalizeWebsite("northwind.com/")).toBe("https://northwind.com");
    expect(normalizeWebsite("javascript:alert(1)")).toBeNull();
    expect(normalizeWebsite("data:text/html,x")).toBeNull();
    expect(organizationUpdateSchema.safeParse({ website: "javascript:alert(1)//a.b" }).success).toBe(false);
  });
  it("refuses addresses that would change a mail header", () => {
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail("a@b.co,c@d.co")).toBe(false);
    expect(isValidEmail("Maya <a@b.co>")).toBe(false);
  });
});

describe("notes", () => {
  it("keeps formatting and drops everything active", () => {
    expect(sanitizeNote('<div>Hi <b>Maya</b></div><script>x()</script><img src=x onerror=y()><a href="javascript:z()">l</a>')).toBe(
      '<p>Hi <strong>Maya</strong></p><a rel="noopener noreferrer nofollow" target="_blank">l</a>',
    );
  });
});

describe("CSV", () => {
  it("reads quotes, line breaks, semicolons and a byte order mark", () => {
    expect(parseCsv('\uFEFFName;Email\r\n"Chen; ""Maya""";a@b.co\r\n\r\n"two\nlines";c@d.co')).toEqual([
      ["Name", "Email"],
      ['Chen; "Maya"', "a@b.co"],
      ["two\nlines", "c@d.co"],
    ]);
  });
  it("recognizes usual headers whatever their case", () => {
    expect(guessMapping(["Full Name", "E-mail Address", "Company", "Job Title", "Mobile Phone", "Labels"])).toEqual({ name: 0, email: 1, organization: 2, title: 3, phone: 4, tags: 5 });
  });
  it("disarms formulas but leaves phone numbers alone", () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("+44 20 7946 0000")).toBe("+44 20 7946 0000");
    expect(csvCell("-1+cmd|x")).toBe("'-1+cmd|x");
  });
});

describe("duplicates", () => {
  const row = (id: string, name: string, phone: string | null = null) => ({ id, name, phone, emailAddress: `${id}@x.test`, title: null, organization: null, location: null, avatarToken: "brand", lastInteractionAt: null, createdAt: new Date(0) });
  it("compares full names only", () => {
    expect(comparableName("Maya  Chen (Northwind)")).toBe("maya chen");
    expect(comparableName("Maya")).toBeNull();
  });
  it("prefers the phone as the reason, ignores switchboards and dismissed pairs", () => {
    const pairs = pairDuplicates([row("a", "Maya Chen", "020 7946 0000"), row("b", "maya chen", "02079460000"), row("c", "Maya"), row("d", "Maya")], new Map(), new Set());
    expect(pairs.map((pair) => [pair.a.id, pair.b.id, pair.basis])).toEqual([["a", "b", "phone"]]);
    const office = ["a", "b", "c", "d"].map((id) => row(id, `Person ${id}`, "020 7946 0000"));
    expect(pairDuplicates(office, new Map(), new Set())).toEqual([]);
    expect(pairDuplicates([row("a", "Maya Chen"), row("b", "Maya Chen")], new Map(), new Set([pairKey("b", "a")]))).toEqual([]);
  });
});

describe("organization at a time", () => {
  const subject = (roles: [string, string | null, string | null][]) =>
    ({ contact: { affiliations: roles.map(([name, start, end]) => ({ organization: { name }, startDate: start && new Date(start), endDate: end && new Date(end) })) } }) as unknown as Subject;
  it("uses the dates of the roles and says nothing when they don't decide", () => {
    const moved = subject([["Old", null, "2026-01-01"], ["New", "2026-01-01", null]]);
    expect(organizationAt(moved, new Date("2025-06-01"))).toBe("Old");
    expect(organizationAt(moved, new Date("2026-06-01"))).toBe("New");
    expect(organizationAt(subject([["A", null, null], ["B", null, null]]), new Date())).toBeNull();
  });
});

describe("automated senders", () => {
  it("are recognized by addresses nobody can answer, not by name", () => {
    for (const email of ["noreply@a.example", "security-noreply@a.example", "do-not-reply@a.example", "no.reply+x@a.example", "notifications@a.example", "mailer-daemon@a.example"]) expect(isAutomatedSender(email), email).toBe(true);
    for (const email of ["noreen.reply@a.example", "nora@a.example", "info@a.example", "bounceback.jones@a.example", "e.fischer@noreply.example"]) expect(isAutomatedSender(email), email).toBe(false);
  });
});
