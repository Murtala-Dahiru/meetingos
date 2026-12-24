/**
 * Module intelligence — the People relationship briefing. (Home's briefing is
 * in `src/lib/server/home/briefing.ts`, next to the facts it words.)
 *
 * The same rules as the rest of Phase 6: deterministic facts are computed
 * from authorized records here; the model only words the summary, grounded in
 * exactly those facts; nothing is invented.
 */

import { loadPerson } from "@/lib/server/people/person";
import { briefText, getBrief } from "@/lib/server/people/profile";
import { prisma } from "@/lib/server/db";
import { logAiUsage } from "./gateway";
import { groundedCompletion } from "./rag";

/* ─── People relationship briefing ────────────────────────────────────────── */

/** The assistant's words over the same records the preparation view lists. */
export async function generateRelationshipBriefing(user: { id: string; email: string; name: string }, contactId: string) {
  const subject = await loadPerson(user, contactId);
  if (!subject || subject.contact.mergedIntoId) return { error: "not-found" as const };
  const { name, emailAddress } = subject.contact;
  const facts = briefText(name, await getBrief(user, subject));
  const sources = facts.map((item, index) => ({ ref: `S${index + 1}`, label: item.label, title: item.title, date: null, excerpt: item.excerpt.slice(0, 1200) }));
  const citations = facts.map((item, index) => ({ ref: `S${index + 1}`, title: item.title, url: item.url }));
  if (sources.length === 0) {
    return { error: null, briefing: null, citations, message: `No meetings, messages or commitments with ${name} are on record yet.` };
  }

  const briefing = await groundedCompletion({
    system: `You prepare the user for a conversation with one of their contacts.

Rules:
- Use ONLY the provided sources and cite them inline as [S1], [S2].
- Three short parts: "On record" (recent contact, confirmed decisions, who owes what), "Not confirmed" (sources marked NOT CONFIRMED; leave out if there are none), "Suggestions" (topics to raise, marked as suggestions).
- Never present an unconfirmed item as agreed.
- Never speculate about the person's feelings, intentions, personality or private life.
- At most 170 words.`,
    question: `Prepare me for ${name} <${emailAddress}>.`,
    sources,
  });

  await logAiUsage(user.id, "people-brief", { engine: "llm", inputChars: sources.reduce((sum, item) => sum + item.excerpt.length, 0), outputChars: briefing.length, durationMs: 0 }).catch(() => {});
  await prisma.aiActivity
    .create({ data: { userId: user.id, feature: "people-brief", action: "generate", detailJson: JSON.stringify({ contactId, sources: sources.length }) } })
    .catch(() => {});
  return { error: null, briefing, citations, message: null };
}
