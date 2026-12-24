import { prisma } from "@/lib/server/db";
import { ownersOfEmails } from "@/lib/server/people/identities";

/**
 * People seen in mail become contacts, recognized by exact address only. An
 * address somebody already has, also as a second one or through a merge,
 * means that person. Names are filled on first sight and never overwritten:
 * the user may have edited them.
 */

/** Mail nobody can answer comes from a system, not a person. */
const AUTOMATED = /(^|[-_.+])(no|do-?not|dont|never)[-_.]?reply([-_.+]|$)|^(mailer-daemon|postmaster|bounces?|notifications?)([-_.+]|$)/i;
export const isAutomatedSender = (email: string) => AUTOMATED.test(email.split("@")[0] ?? "");

export interface ParticipantSighting {
  email: string;
  name: string;
  role: string;
  sentAt: Date;
}

export async function upsertContactsFromSightings(userId: string, ownerEmail: string, sightings: ParticipantSighting[]): Promise<void> {
  const owner = ownerEmail.trim().toLowerCase();
  const byEmail = new Map<string, ParticipantSighting>();
  for (const sighting of sightings) {
    const email = sighting.email.trim().toLowerCase();
    if (!email || email === owner) continue;
    const existing = byEmail.get(email);
    if (!existing || sighting.sentAt > existing.sentAt) byEmail.set(email, { ...sighting, email });
  }
  const people = [...byEmail.values()];
  if (people.length === 0) return;

  const known = await ownersOfEmails(userId, people.map((person) => person.email));
  const unknown = people.filter((person) => !known.has(person.email) && !isAutomatedSender(person.email));
  if (unknown.length > 0) {
    await prisma.contact.createMany({
      skipDuplicates: true,
      data: unknown.map((person) => ({ userId, emailAddress: person.email, name: person.name.trim() || person.email, lastInteractionAt: person.sentAt })),
    });
  }

  // Only ever move the last interaction forward.
  const latest = new Map<string, Date>();
  for (const person of people) {
    const id = known.get(person.email)?.id;
    if (id && !(latest.get(id)! >= person.sentAt)) latest.set(id, person.sentAt);
  }
  if (latest.size === 0) return;
  await prisma.$executeRaw`
    UPDATE "Contact" AS c
    SET "lastInteractionAt" = seen.at::timestamp
    FROM unnest(${[...latest.keys()]}::text[], ${[...latest.values()].map((at) => at.toISOString().slice(0, -1))}::text[]) AS seen(id, at)
    WHERE c."id" = seen.id AND c."userId" = ${userId}
      AND (c."lastInteractionAt" IS NULL OR c."lastInteractionAt" < seen.at::timestamp)`;
}
