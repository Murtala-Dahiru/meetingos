import { prisma } from "@/lib/server/db";

/**
 * Contact resolution (Parts 5.1, 6.1) — identity by exact email address only.
 * No fuzzy matching, no name-based merging: two people are the same person
 * when their addresses say so. Names are filled on first sight and never
 * overwritten afterwards (the user may have edited them).
 */

export interface ParticipantSighting {
  email: string;
  name: string;
  role: string;
  sentAt: Date;
}

export async function upsertContactsFromSightings(
  userId: string,
  ownerEmail: string,
  sightings: ParticipantSighting[],
): Promise<void> {
  const byEmail = new Map<string, ParticipantSighting>();
  for (const sighting of sightings) {
    const email = sighting.email.trim().toLowerCase();
    if (!email || email === ownerEmail.trim().toLowerCase()) continue;
    const existing = byEmail.get(email);
    if (!existing || sighting.sentAt > existing.sentAt) {
      byEmail.set(email, { ...sighting, email });
    }
  }

  for (const sighting of byEmail.values()) {
    const name = sighting.name.trim() || sighting.email;
    await prisma.contact.upsert({
      where: { userId_emailAddress: { userId, emailAddress: sighting.email } },
      create: {
        userId,
        emailAddress: sighting.email,
        name,
        lastInteractionAt: sighting.sentAt,
      },
      update: {}, // names are never overwritten; only the timestamp advances
    });
    // Advance lastInteractionAt without ever moving it backwards.
    await prisma.contact.updateMany({
      where: {
        userId,
        emailAddress: sighting.email,
        lastInteractionAt: { lt: sighting.sentAt },
      },
      data: { lastInteractionAt: sighting.sentAt },
    });
  }
}
