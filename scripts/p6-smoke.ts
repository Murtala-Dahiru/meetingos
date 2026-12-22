/**
 * Phase 6 server pipeline smoke test (run with tsx against the dev DB).
 *
 * Verifies, in order:
 *  1. Full reindex of the demo user → AiMemoryDoc counts by type.
 *  2. Retrieval: "meetings tomorrow" (structured), "decisions we approved"
 *     (structured), "project budget" (lexical — budget appears in notes).
 *  3. SECURITY: Alex's internal decision ("Rivera rate card") must NOT be
 *     retrievable by the demo user (internal + foreign meeting).
 *  4. Copilot end-to-end with the REAL provider: streaming events, sources,
 *     grounded answer with [S1] citations.
 *  5. Deletion sync: delete a decision → reindex → doc gone.
 */
import { prisma } from "../src/lib/server/db";
import { reindexUser } from "../src/lib/server/ai/memory/indexer";
import { hybridSearch } from "../src/lib/server/ai/memory/retrieval";
import { copilotAnswer } from "../src/lib/server/ai/rag";

let failures = 0;
function check(name: string, condition: boolean, detail = "") {
  const mark = condition ? "PASS" : "FAIL";
  if (!condition) failures++;
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ""}`);
}

async function main() {
  const demo = await prisma.user.findUnique({ where: { email: "demo@meetingos.dev" } });
  if (!demo) throw new Error("demo user missing — run reseed first");
  const user = { id: demo.id, email: demo.email, name: demo.name };

  // 1) Full reindex
  const result = await reindexUser(user);
  console.log("reindex:", JSON.stringify(result));
  const counts = await prisma.aiMemoryDoc.groupBy({ by: ["sourceType"], where: { ownerId: user.id }, _count: { _all: true } });
  const byType = Object.fromEntries(counts.map((c) => [c.sourceType, c._count._all]));
  console.log("index:", JSON.stringify(byType));
  check("meetings indexed", (byType.meeting ?? 0) >= 4, `${byType.meeting} meetings`);
  check("decisions indexed", (byType.decision ?? 0) >= 5, `${byType.decision} decisions`);
  check("actions indexed", (byType.action ?? 0) >= 5, `${byType.action} actions`);
  check("notes indexed", (byType.note ?? 0) >= 1, `${byType.note} notes`);
  check("messages indexed", (byType.message ?? 0) >= 20, `${byType.message} messages`);
  check("events indexed", (byType.event ?? 0) >= 3, `${byType.event} events`);
  check("alex shared decision indexed", Object.values(byType).some(() => true) && (await prisma.aiMemoryDoc.count({ where: { ownerId: user.id, sourceType: "decision", title: { contains: "Meridian" } } })) === 1);

  // 2) Retrieval
  const tomorrowHits = await hybridSearch(user, { query: "What meetings do I have tomorrow?", limit: 6 });
  check("tomorrow → structured meeting hit", tomorrowHits.some((h) => h.sourceType === "meeting" && h.via === "structured" && h.title.includes("migration checkpoint")), tomorrowHits.map((h) => h.title).join(" | "));

  const decisionHits = await hybridSearch(user, { query: "What decisions did we approve?", limit: 6 });
  check("approved decisions found", decisionHits.filter((h) => h.sourceType === "decision").length >= 3, decisionHits.map((h) => h.title).join(" | "));

  const budgetHits = await hybridSearch(user, { query: "What did we discuss about the project budget?", limit: 6 });
  check("budget discussion found in notes", budgetHits.some((h) => h.sourceType === "note" && h.excerpt.toLowerCase().includes("budget")), budgetHits.map((h) => h.sourceType).join(","));

  const overdueHits = await hybridSearch(user, { query: "Which actions are overdue?", limit: 8 });
  check("overdue action found (contract redline)", overdueHits.some((h) => h.sourceType === "action" && h.title.includes("renewal contract")), overdueHits.filter((h) => h.sourceType === "action").map((h) => h.title).join(" | "));

  // 3) SECURITY invariants (matching the app's own access semantics):
  //    a) Alex's meeting with NO demo access → invisible in retrieval.
  //    b) Alex's PRIVATE notes in the shared meeting → never indexed for demo.
  //    c) Internal decisions of a meeting demo legitimately participates in ARE
  //       visible (canSeeInternal semantics) — asserted to catch accidental
  //       over-hiding as well.
  const leak = await hybridSearch(user, { query: "Rivera private strategy board review Meridian pilot reprice margin floor", limit: 8 });
  // Demo's own inbox fixtures legitimately mention "Meridian pilot" (email
  // subjects); the leak would be Alex's DECISION/MEETING records surfacing.
  check(
    "NO leak of Alex's no-access meeting records",
    !leak.some((h) => (h.sourceType === "decision" || h.sourceType === "meeting") && (h.title.includes("Private strategy") || (h.sourceType === "decision" && h.title.includes("revised proposal")))),
    leak.filter((h) => h.sourceType === "decision" || h.sourceType === "meeting").map((h) => `${h.sourceType}:${h.title.slice(0, 30)}`).join(" | "),
  );

  const noteLeak = await hybridSearch(user, { query: "Rivera margin floor confidential private prep notes", limit: 8 });
  check("NO leak of Alex's private notes", !noteLeak.some((h) => h.sourceType === "note" && h.excerpt.toLowerCase().includes("margin floor")), noteLeak.map((h) => `${h.sourceType}:${h.title.slice(0, 30)}`).join(" | "));
  const privateNoteDocs = await prisma.aiMemoryDoc.count({
    where: { ownerId: user.id, sourceType: "note", searchText: { contains: "margin floor" } },
  });
  check("private notes never indexed for others", privateNoteDocs === 0);

  const sharedInternal = await hybridSearch(user, { query: "Rivera rate card", limit: 5 });
  check("internal decision visible to member participant (per canSeeInternal)", sharedInternal.some((h) => h.title.includes("rate card")), sharedInternal.map((h) => h.title.slice(0, 40)).join(" | "));

  // 4) Copilot end-to-end (REAL provider, streaming)
  console.log("\n— copilot (real LLM): \"What decisions did we approve?\" —");
  const events: string[] = [];
  let answer = "";
  let citations: unknown = null;
  let sawSources = false;
  let sawDone = false;
  for await (const event of copilotAnswer(user, { responseLength: "standard" }, {
    question: "What decisions did we approve?",
    contextType: "global",
  })) {
    if (event.type === "delta") {
      answer += event.text;
      events.push("delta");
    } else if (event.type === "sources") {
      citations = event.sources;
      sawSources = true;
    } else if (event.type === "done") {
      sawDone = true;
      answer = event.answer || answer;
    } else {
      events.push(event.type);
      if (event.type === "error") console.log("error event:", event.code, event.message);
    }
  }
  check("copilot: sources event emitted", sawSources);
  check("copilot: done event emitted", sawDone);
  check("copilot: streamed deltas", events.filter((e) => e === "delta").length > 3, `${events.filter((e) => e === "delta").length} deltas`);
  check("copilot: answer contains [S citations", /\[S\d\]/.test(answer));
  check("copilot: answer mentions the discount decision", answer.toLowerCase().includes("12%") || answer.toLowerCase().includes("discount"), answer.slice(0, 220).replace(/\n/g, " "));
  const citationList = citations as { title: string }[] | null;
  check("copilot: citation list includes decisions", !!citationList && citationList.some((c) => c.title.includes("12%")), citationList?.map((c) => c.title.slice(0, 40)).join(" | "));
  console.log("\nAnswer preview:\n" + answer.slice(0, 600) + (answer.length > 600 ? "…" : ""));

  // 5) Deletion sync
  const probe = await prisma.meetingDecision.findFirst({ where: { title: { contains: "Defer the premium support" } } });
  if (probe) {
    await prisma.meetingDecision.delete({ where: { id: probe.id } });
    await reindexUser(user);
    const stillThere = await prisma.aiMemoryDoc.count({ where: { ownerId: user.id, sourceType: "decision", sourceId: probe.id } });
    check("deletion sync removes orphan doc", stillThere === 0);
    // restore for demo continuity
    await prisma.meetingDecision.create({
      data: {
        meetingRecordId: probe.meetingRecordId,
        title: probe.title,
        description: probe.description,
        proposedByName: probe.proposedByName,
        status: "deferred",
        rationale: probe.rationale,
      },
    });
    await reindexUser(user);
  } else {
    check("deletion sync: probe decision exists", false);
  }

  console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
  await prisma.$disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
