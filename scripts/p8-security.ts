/**
 * Phase 8 security suite — verifies the People module's permission model:
 *  - unauthenticated access is rejected on every endpoint
 *  - cross-tenant/cross-user isolation both directions (demo ↔ alex)
 *  - private notes never leak through exports or other users
 *  - source-level permission enforcement: no timeline event references a
 *    meeting the user cannot access (the "contact profile ≠ access grant" rule)
 *  - import guards (oversized payload rejected)
 *  - audit trail records the sensitive operations
 *
 * Usage: npx tsx scripts/p8-security.ts  (dev server on :3000)
 */
const BASE = "http://localhost:3000";
let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function api(path: string, init: RequestInit = {}, cookie = "") {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(init.headers ?? {}) },
  });
  const setCookie = response.headers.get("set-cookie");
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: response.status, body, cookie: setCookie ? setCookie.split(";")[0]! : cookie };
}

async function main() {
  console.log("Phase 8 security suite\n======================");

  // Session bootstrapping: demo via demo-sign-in, alex via real credentials.
  const demo = await api("/api/auth/demo-sign-in", { method: "POST", body: "{}" });
  const demoCookie = demo.cookie;
  const alex = await api("/api/auth/sign-in", {
    method: "POST",
    body: JSON.stringify({ email: "alex@meetingos.dev", password: "preview2026" }),
  });
  const alexCookie = alex.cookie;
  check("demo session", demo.status === 200);
  check("alex session (second user)", alex.status === 200 && alex.body.ok === true, JSON.stringify(alex.body).slice(0, 120));
  if (!demoCookie || !alexCookie) return summary();

  // ── 1. Unauthenticated access ─────────────────────────────────────────────
  const demoContacts = ((await api("/api/people", {}, demoCookie)).body.contacts ?? []) as Array<Record<string, unknown>>;
  const target = demoContacts.find((c) => c.emailAddress === "sarah.chen@meridianhealth.com") ?? demoContacts[0];
  const demoOrgs = ((await api("/api/people/organizations", {}, demoCookie)).body.organizations ?? []) as Array<Record<string, unknown>>;
  const orgId = String(demoOrgs[0]?.id ?? "");

  const anon = await Promise.all([
    api("/api/people"),
    api(`/api/people/${target?.id}`),
    api(`/api/people/${target?.id}/timeline`),
    api(`/api/people/${target?.id}/ops`, { method: "POST", body: JSON.stringify({ op: "star", value: true }) }),
    api("/api/people/merge", { method: "POST", body: JSON.stringify({ action: "preview", survivorId: "x", mergedId: "y" }) }),
    api("/api/people/import", { method: "POST", body: JSON.stringify({ action: "plan", csv: "a,b\n1,2", mapping: { email: "b" } }) }),
    api("/api/people/export"),
  ]);
  check("unauthenticated requests all 401", anon.every((r) => r.status === 401), anon.map((r) => r.status).join(","));

  // ── 2. Cross-user isolation: alex cannot touch demo's people data ────────
  const alexList = await api("/api/people", {}, alexCookie);
  const alexContacts = (alexList.body.contacts ?? []) as Array<Record<string, unknown>>;
  check("alex sees own (empty-ish) directory, not demo's", alexContacts.every((c) => c.emailAddress !== "sarah.chen@meridianhealth.com"));

  const cross = await Promise.all([
    api(`/api/people/${target.id}`, {}, alexCookie),
    api(`/api/people/${target.id}`, { method: "PATCH", body: JSON.stringify({ name: "Hacked" }) }, alexCookie),
    api(`/api/people/${target.id}`, { method: "DELETE" }, alexCookie),
    api(`/api/people/${target.id}/timeline`, {}, alexCookie),
    api(`/api/people/${target.id}/ops`, { method: "POST", body: JSON.stringify({ op: "star", value: true }) }, alexCookie),
    api(`/api/people/${target.id}/ops`, { method: "POST", body: JSON.stringify({ op: "add-note", note: { body: "injected", visibility: "shared" } }) }, alexCookie),
  ]);
  check("cross-user contact access all 404", cross.every((r) => r.status === 404), cross.map((r) => r.status).join(","));

  const crossMerge = await api("/api/people/merge", {
    method: "POST",
    body: JSON.stringify({ action: "execute", survivorId: String(target.id), mergedId: String(demoContacts.find((c) => c.emailAddress === "sarah.chen@northwind.example")?.id ?? "x") }),
  }, alexCookie);
  check("cross-user merge refused", crossMerge.status === 404);

  // Page routes stream the shell before notFound() resolves, so the status
  // can be 200 — the enforcement proof is content-level: alex must get the
  // not-found page, never the organization's data.
  const crossOrgPage = await fetch(`${BASE}/people/org/${orgId}`, { headers: { Cookie: alexCookie }, redirect: "manual" });
  const crossOrgHtml = await crossOrgPage.text();
  check(
    "cross-user org profile page shows not-found, no org data for alex",
    crossOrgHtml.includes("not-found") || crossOrgHtml.includes("404"),
    `status=${crossOrgPage.status}`,
  );
  check("cross-user org page leaks no organization data", !crossOrgHtml.includes(String(demoOrgs[0]?.name ?? "___")));
  const crossContactPage = await fetch(`${BASE}/people/${target.id}`, { headers: { Cookie: alexCookie }, redirect: "manual" });
  const crossContactHtml = await crossContactPage.text();
  check(
    "cross-user contact profile page shows not-found, no contact data",
    (crossContactHtml.includes("not-found") || crossContactHtml.includes("404")) && !crossContactHtml.includes(String(target.name)),
  );

  // Demo still intact after the attempted mutations.
  const demoCheck = await api(`/api/people/${target.id}`, {}, demoCookie);
  const demoContact = ((demoCheck.body.profile ?? {}) as Record<string, unknown>).contact as Record<string, unknown>;
  check("demo contact intact after cross-user attempts", demoCheck.status === 200 && demoContact.name !== "Hacked");
  const demoNotes = ((demoCheck.body.profile ?? {}) as Record<string, unknown>).notes as Array<Record<string, unknown>>;
  check("no injected note from alex", !demoNotes.some((n) => n.body === "injected"));

  // ── 3. Private note protection ───────────────────────────────────────────
  const demoExport = await fetch(`${BASE}/api/people/export`, { headers: { Cookie: demoCookie } });
  const demoCsv = await demoExport.text();
  check("demo export omits private note bodies", !demoCsv.includes("prefers early-morning calls"));
  const alexExport = await fetch(`${BASE}/api/people/export`, { headers: { Cookie: alexCookie } });
  const alexCsv = await alexExport.text();
  check("alex export contains none of demo's data", !alexCsv.includes("sarah.chen@meridianhealth.com") && !alexCsv.includes("Northwind Traders"));

  // Private notes never reach another user's AI briefing for this contact.
  const alexBrief = await api("/api/ai/people/brief", {
    method: "POST",
    body: JSON.stringify({ contactId: String(target.id) }),
  }, alexCookie);
  check("cross-user AI briefing refused", alexBrief.status === 404);

  // ── 4. Source-level permission enforcement (invariant) ───────────────────
  // For every demo contact, every timeline event that references a meeting
  // must reference a meeting demo can access — a contact profile never widens
  // meeting access.
  const { prisma } = await import("../src/lib/server/db");
  const { accessibleMeetingIds } = await import("../src/lib/server/ai/memory/retrieval");
  const demoUser = await prisma.user.findUniqueOrThrow({ where: { email: "demo@meetingos.dev" } });
  const scope = await accessibleMeetingIds({ id: demoUser.id, email: demoUser.email });
  const accessible = new Set([...scope.ownIds, ...scope.foreign.keys()]);
  const privateAlexMeeting = await prisma.meetingRecord.findFirst({
    where: { user: { email: "alex@meetingos.dev" }, title: { contains: "Private strategy" } },
    select: { id: true, title: true },
  });
  let violations = 0;
  let meetingEvents = 0;
  for (const contact of demoContacts.slice(0, 12)) {
    const page = await api(`/api/people/${contact.id}/timeline?limit=100`, {}, demoCookie);
    const events = (page.body.events ?? []) as Array<Record<string, unknown>>;
    for (const event of events) {
      const href = String(event.href ?? "");
      const match = href.match(/^\/meetings\/([^/?]+)/);
      if (match) {
        meetingEvents += 1;
        if (!accessible.has(match[1]!)) violations += 1;
      }
    }
  }
  check(
    `timeline meeting references all within access scope (${meetingEvents} checked)`,
    meetingEvents > 0 && violations === 0,
    `violations=${violations}`,
  );
  check(
    "alex's private strategy meeting unreachable via people",
    privateAlexMeeting == null || !demoContacts.some(() => accessible.has(privateAlexMeeting.id)),
  );

  // ── 5. Import guards ──────────────────────────────────────────────────────
  const oversized = "a,".repeat(1_100_000);
  const tooBig = await api("/api/people/import", {
    method: "POST",
    body: JSON.stringify({ action: "plan", csv: oversized, mapping: { email: "b" } }),
  }, demoCookie);
  check("oversized import payload rejected", tooBig.status === 400 || tooBig.status === 413);

  // ── 6. Audit trail ────────────────────────────────────────────────────────
  const audit = await prisma.auditEvent.findMany({
    where: { userId: demoUser.id, action: { in: ["contact.create", "contact.merge", "contact.export", "contact.import", "contact.archive", "contact.note.create"] } },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { action: true, metadata: true },
  });
  const auditActions = new Set(audit.map((a) => a.action));
  check(
    "audit trail records people operations",
    auditActions.has("contact.merge") && auditActions.has("contact.export") && auditActions.has("contact.import"),
    [...auditActions].join(","),
  );
  const mergeAudit = audit.find((a) => a.action === "contact.merge");
  check(
    "merge audit metadata carries ids, never note bodies",
    mergeAudit != null && !JSON.stringify(mergeAudit.metadata).includes("prefers early-morning calls"),
  );

  await prisma.$disconnect();
  summary();
}

function summary() {
  console.log(`\n${passed} passed · ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
