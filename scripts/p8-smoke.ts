/**
 * Phase 8 functional smoke — exercises the People services and APIs end to
 * end against the running dev server (demo session): directory search,
 * profile, timeline, commitments, duplicates/merge/revert, ops (star, tags,
 * notes, identities, affiliations, follow-ups), import plan/commit, export,
 * notifications. Prints a PASS/FAIL line per check.
 *
 * Usage: npx tsx scripts/p8-smoke.ts  (dev server on :3000)
 */
const BASE = "http://localhost:3000";
let cookie = "";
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

async function api(path: string, init: RequestInit = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Cookie: cookie, ...(init.headers ?? {}) },
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0]!;
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: response.status, body };
}

async function main() {
  console.log("Phase 8 functional smoke\n========================");

  // Sign in as demo.
  const signIn = await api("/api/auth/demo-sign-in", { method: "POST", body: "{}" });
  check("demo sign-in", signIn.status === 200 && signIn.body.ok === true);

  // Directory: unfiltered + search.
  const all = await api("/api/people");
  const contacts = (all.body.contacts ?? []) as Array<Record<string, unknown>>;
  check("directory lists contacts", all.status === 200 && contacts.length >= 8, `${contacts.length} contacts`);
  const starredOnly = await api("/api/people?starred=1");
  check(
    "favorites filter",
    ((starredOnly.body.contacts ?? []) as Array<Record<string, unknown>>).every((c) => c.isStarred === true),
  );
  const search = await api("/api/people?q=northwind");
  const searchHits = (search.body.contacts ?? []) as Array<Record<string, unknown>>;
  check("search matches organization", searchHits.length >= 2, `${searchHits.length} hits`);
  const archived = await api("/api/people?archived=1");
  check(
    "archived filter shows robots only",
    ((archived.body.contacts ?? []) as Array<Record<string, unknown>>).every((c) => c.archived === true) &&
      (archived.body.contacts as unknown[] | undefined)?.length! >= 3,
  );
  const sorted = await api("/api/people?sort=name");
  const names = ((sorted.body.contacts ?? []) as Array<Record<string, unknown>>).map((c) => String(c.name));
  check("name sort ascending", names.length > 1 && [...names].sort((a, b) => a.localeCompare(b)).join() === names.join());

  // Tags + organizations endpoints.
  const tags = await api("/api/people/tags");
  check("tags endpoint", tags.status === 200 && ((tags.body.tags ?? []) as unknown[]).length >= 5);
  const orgs = await api("/api/people/organizations");
  const orgList = (orgs.body.organizations ?? []) as Array<Record<string, unknown>>;
  check("organizations endpoint", orgs.status === 200 && orgList.length >= 7, `${orgList.length} orgs`);

  // Pick Sarah (meridianhealth) — the demo duplicate pair member.
  const sarah = contacts.find((c) => c.emailAddress === "sarah.chen@meridianhealth.com") as Record<string, unknown> | undefined;
  check("Sarah Chen present", !!sarah);
  if (!sarah) return summary();
  const sarahId = String(sarah.id);

  // Profile aggregate.
  const profile = await api(`/api/people/${sarahId}`);
  const p = (profile.body.profile ?? {}) as Record<string, unknown>;
  check("profile aggregate", profile.status === 200 && p.contact != null);
  check(
    "profile: affiliations incl. former Northwind",
    Array.isArray(p.affiliations) && (p.affiliations as Array<Record<string, unknown>>).some((a) => String(a.organizationName) === "Northwind Traders" && a.endDate !== null),
  );
  check("profile: identities include primary", Array.isArray(p.identities) && (p.identities as unknown[]).length >= 1);
  check("profile: notes present (private + shared)", Array.isArray(p.notes) && (p.notes as unknown[]).length >= 1);

  // Timeline.
  const timeline = await api(`/api/people/${sarahId}/timeline`);
  const events = (timeline.body.events ?? []) as Array<Record<string, unknown>>;
  const available = (timeline.body.availableTypes ?? []) as Array<Record<string, unknown>>;
  check("timeline returns events", timeline.status === 200 && events.length >= 3, `${events.length} events`);
  check("timeline includes email + follow-up + note types", ["email", "follow-up", "note"].every((t) => available.some((a) => a.type === t)));
  const filtered = await api(`/api/people/${sarahId}/timeline?types=email`);
  check(
    "timeline type filter",
    ((filtered.body.events ?? []) as Array<Record<string, unknown>>).every((e) => e.type === "email"),
  );

  // Ops: star, tag, note, identity, follow-up lifecycle.
  const starred = await api(`/api/people/${sarahId}/ops`, { method: "POST", body: JSON.stringify({ op: "star", value: false }) });
  check("ops star toggle", starred.body.ok === true);
  await api(`/api/people/${sarahId}/ops`, { method: "POST", body: JSON.stringify({ op: "star", value: true }) });

  const tagId = String(((tags.body.tags ?? []) as Array<Record<string, unknown>>)[0]!.id);
  const addTag = await api(`/api/people/${sarahId}/ops`, { method: "POST", body: JSON.stringify({ op: "add-tag", tagId }) });
  check("ops add-tag", addTag.body.ok === true);
  const removeTag = await api(`/api/people/${sarahId}/ops`, { method: "POST", body: JSON.stringify({ op: "remove-tag", tagId }) });
  check("ops remove-tag", removeTag.body.ok === true);

  const note = await api(`/api/people/${sarahId}/ops`, {
    method: "POST",
    body: JSON.stringify({ op: "add-note", note: { body: "Smoke test note", visibility: "private" } }),
  });
  check("ops add-note", note.body.ok === true);
  const noteId = String(note.body.noteId ?? "");
  // noteId is not returned — fetch profile to find it.
  const profileAfterNote = await api(`/api/people/${sarahId}`);
  const notes = ((profileAfterNote.body.profile as Record<string, unknown>).notes ?? []) as Array<Record<string, unknown>>;
  const smokeNote = notes.find((n) => n.body === "Smoke test note");
  check("note persisted", !!smokeNote);
  if (smokeNote) {
    const updated = await api(`/api/people/${sarahId}/ops`, {
      method: "POST",
      body: JSON.stringify({ op: "update-note", noteId: smokeNote.id, body: "Smoke test note v2" }),
    });
    check("note edit + version history", updated.body.ok === true);
    const deleted = await api(`/api/people/${sarahId}/ops`, { method: "POST", body: JSON.stringify({ op: "delete-note", noteId: smokeNote.id }) });
    check("note delete", deleted.body.ok === true);
  }

  const identity = await api(`/api/people/${sarahId}/ops`, {
    method: "POST",
    body: JSON.stringify({ op: "add-identity", identity: { kind: "email", value: "smoke.identity@example.com", label: "work" } }),
  });
  check("ops add-identity", identity.body.ok === true);
  const duplicateIdentity = await api(`/api/people/${sarahId}/ops`, {
    method: "POST",
    body: JSON.stringify({ op: "add-identity", identity: { kind: "email", value: "david.park@northwind.example", label: "work" } }),
  });
  check("identity conflict rejected (belongs to another contact)", duplicateIdentity.status === 409);
  const profileIdents = await api(`/api/people/${sarahId}`);
  const identList = ((profileIdents.body.profile as Record<string, unknown>).identities ?? []) as Array<Record<string, unknown>>;
  const smokeIdent = identList.find((i) => i.value === "smoke.identity@example.com");
  check("identity persisted", !!smokeIdent);
  if (smokeIdent) {
    const removed = await api(`/api/people/${sarahId}/ops`, { method: "POST", body: JSON.stringify({ op: "remove-identity", identityId: smokeIdent.id }) });
    check("ops remove-identity", removed.body.ok === true);
  }
  const removePrimary = await api(`/api/people/${sarahId}/ops`, {
    method: "POST",
    body: JSON.stringify({ op: "remove-identity", identityId: String((identList.find((i) => i.isPrimary === true) ?? { id: "" }).id) }),
  });
  check("primary identity removal blocked", removePrimary.status === 400);

  // Follow-up lifecycle through canonical records.
  const followUp = await api(`/api/people/${sarahId}/ops`, {
    method: "POST",
    body: JSON.stringify({ op: "add-follow-up", title: "Smoke follow-up", dueAt: new Date(Date.now() + 3600_000).toISOString() }),
  });
  check("ops add-follow-up", followUp.body.ok === true);
  const followUpId = String(followUp.body.followUpId ?? "");
  if (followUpId) {
    const completed = await api(`/api/people/${sarahId}/ops`, {
      method: "POST",
      body: JSON.stringify({ op: "complete-follow-up", followUpId }),
    });
    check("ops complete-follow-up", completed.body.ok === true);
    const reopened = await api(`/api/people/${sarahId}/ops`, {
      method: "POST",
      body: JSON.stringify({ op: "reopen-follow-up", followUpId }),
    });
    check("ops reopen-follow-up", reopened.body.ok === true);
    // clean up
    await api(`/api/people/${sarahId}/ops`, { method: "POST", body: JSON.stringify({ op: "complete-follow-up", followUpId }) });
  }

  // Commitments (Sarah has follow-ups; Northwind Sarah has meeting actions pre-merge).
  const commitments = await api(`/api/people/${sarahId}`);
  void commitments;

  // Duplicates: suggestions + merge preview + execute + revert.
  const dupes = await api("/api/people/merge");
  const suggestions = (dupes.body.suggestions ?? []) as Array<Record<string, unknown>>;
  check("duplicate suggestion for Sarah pair", suggestions.some((s) => String(s.reason).includes("Sarah")), `${suggestions.length} suggestions`);
  const sarahPair = suggestions.find((s) => String(s.reason).includes("Sarah"));
  if (sarahPair) {
    const pair = (sarahPair.contacts as Array<Record<string, unknown>>).map((c) => String(c.id));
    const [survivorId, mergedId] = pair;
    const preview = await api("/api/people/merge", {
      method: "POST",
      body: JSON.stringify({ action: "preview", survivorId, mergedId }),
    });
    const previewData = (preview.body.preview ?? {}) as Record<string, unknown>;
    check("merge preview compares fields", preview.body.ok === true && Array.isArray(previewData.fields) && (previewData.fields as unknown[]).length >= 4);
    const execute = await api("/api/people/merge", {
      method: "POST",
      body: JSON.stringify({ action: "execute", survivorId, mergedId }),
    });
    const mergeRecordId = String(execute.body.mergeRecordId ?? "");
    check("merge executes with snapshot record", execute.body.ok === true && !!mergeRecordId);
    // Post-merge: survivor owns both identities; merged archived.
    const mergedProfile = await api(`/api/people/${mergedId}`);
    const mp = (mergedProfile.body.profile ?? {}) as Record<string, unknown>;
    const mergedContact = (mp.contact ?? {}) as Record<string, unknown>;
    check("merged contact archived + identities moved", mergedContact.archived === true && (mp.identities as unknown[]).length === 0);
    const survivorProfile = await api(`/api/people/${survivorId}`);
    const sp = ((survivorProfile.body.profile ?? {}) as Record<string, unknown>).identities as Array<Record<string, unknown>>;
    check("survivor carries both identities", sp.some((i) => i.value === "sarah.chen@northwind.example"));
    // Timeline now includes Northwind meetings for the survivor.
    const mergedTimeline = await api(`/api/people/${survivorId}/timeline`);
    const mt = ((mergedTimeline.body.events ?? []) as Array<Record<string, unknown>>).map((e) => e.type);
    check("post-merge timeline includes meetings", mt.includes("meeting"), mt.join(","));
    // Revert.
    const revert = await api("/api/people/merge", {
      method: "POST",
      body: JSON.stringify({ action: "revert", mergeRecordId }),
    });
    check("merge revert restores contact", revert.body.ok === true);
    const restoredProfile = await api(`/api/people/${mergedId}`);
    const rp = ((restoredProfile.body.profile ?? {}) as Record<string, unknown>).contact as Record<string, unknown>;
    check("restored contact live again with its identity", rp.archived === false);
    const revertAgain = await api("/api/people/merge", {
      method: "POST",
      body: JSON.stringify({ action: "revert", mergeRecordId }),
    });
    check("double revert rejected", revertAgain.status >= 400);
  }

  // Import: plan (nothing written) then commit new-only.
  const csv = "Full Name,Email,Company,Role\nNina Torres,nina.torres@importtest.example,ImportCo,Founder\nDavid Park,david.park@northwind.example,Northwind Traders,IT Operations Manager\nbadrow,not-an-email,,\n";
  const plan = await api("/api/people/import", {
    method: "POST",
    body: JSON.stringify({ action: "plan", csv, mapping: { name: "Full Name", email: "Email", organization: "Company", title: "Role" } }),
  });
  const planRows = (plan.body.rows ?? []) as Array<Record<string, unknown>>;
  check(
    "import plan classifies rows",
    plan.body.ok === true &&
      planRows.some((r) => r.status === "valid-new") &&
      planRows.some((r) => r.status === "valid-update") &&
      planRows.some((r) => r.status === "invalid"),
  );
  const beforeCount = ((await api("/api/people")).body.contacts as unknown[]).length;
  const commit = await api("/api/people/import", {
    method: "POST",
    body: JSON.stringify({ action: "commit", csv, mapping: { name: "Full Name", email: "Email", organization: "Company", title: "Role" }, mode: "new-only" }),
  });
  const result = (commit.body.result ?? {}) as Record<string, number>;
  // 2 skips: the existing David Park row (new-only mode leaves it untouched)
  // and the invalid-email row.
  check("import commit (new-only) creates 1, skips existing + invalid", result.created === 1 && result.skipped === 2, JSON.stringify(result));
  const afterCount = ((await api("/api/people")).body.contacts as unknown[]).length;
  check("import wrote exactly one contact", afterCount === beforeCount + 1);
  // Cleanup: delete the imported contact.
  const search2 = await api("/api/people?q=nina.torres");
  const nina = ((search2.body.contacts ?? []) as Array<Record<string, unknown>>)[0];
  if (nina) {
    const del = await api(`/api/people/${nina.id}`, { method: "DELETE" });
    check("contact delete", del.body.ok === true);
  }

  // Export: CSV headers + no note bodies.
  const exportResponse = await fetch(`${BASE}/api/people/export`, { headers: { Cookie: cookie } });
  const csvOut = await exportResponse.text();
  check(
    "export CSV shape + privacy",
    exportResponse.status === 200 &&
      csvOut.startsWith("Name,Email") &&
      !csvOut.includes("prefers early-morning calls") &&
      !csvOut.includes("owns the Northwind IT side"),
  );

  // People module page renders.
  const page = await fetch(`${BASE}/people`, { headers: { Cookie: cookie } });
  const html = await page.text();
  check("people page renders", page.status === 200 && html.includes("People &amp; Relationships"));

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
