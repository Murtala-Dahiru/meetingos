import sanitizeHtml from "sanitize-html";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { htmlToPlainText } from "@/lib/server/sanitize";
import { listMemberships } from "@/lib/server/tenant";
import { TX } from "./contacts";
import { fail, type Result } from "./model";

/**
 * Notes about a person. A note is private to its author unless the author
 * shares it with a workspace. A shared note can be read, never edited, by
 * members of that workspace who have the same person (the same address) in
 * their own People. Leaving the workspace, on either side, ends that.
 */

const NOTE_HTML: sanitizeHtml.IOptions = {
  allowedTags: ["p", "br", "strong", "em", "u", "s", "ul", "ol", "li", "a", "h3", "blockquote"],
  allowedAttributes: { a: ["href", "rel", "target"] },
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  transformTags: {
    b: "strong",
    i: "em",
    strike: "s",
    div: "p",
    h1: "h3",
    h2: "h3",
    a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer nofollow", target: "_blank" }),
  },
};
export const sanitizeNote = (html: string): string => sanitizeHtml(html, NOTE_HTML).trim();

export interface ContactNoteView {
  id: string;
  /** Sanitized HTML, or plain text for older notes. */
  body: string;
  format: "html" | "text";
  authorName: string;
  mine: boolean;
  pinned: boolean;
  sharedWith: { id: string; name: string } | null;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export async function listContactNotes(viewer: { id: string; name: string }, contactId: string, emails: string[]): Promise<{ notes: ContactNoteView[]; workspaces: { id: string; name: string }[] }> {
  const workspaces = (await listMemberships(viewer.id)).filter((item) => !item.personal).map((item) => ({ id: item.organizationId, name: item.name }));
  const rows = await prisma.contactNote.findMany({
    where: {
      OR: [
        { contactId, authorId: viewer.id },
        {
          visibility: "shared",
          organizationId: { in: workspaces.map((item) => item.id) },
          authorId: { not: viewer.id },
          contact: { OR: [{ emailAddress: { in: emails } }, { identities: { some: { kind: "email", value: { in: emails } } } }] },
        },
      ],
    },
    include: { organization: { select: { id: true, name: true } }, _count: { select: { versions: true } } },
    orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
    take: 100,
  });
  const foreign = rows.filter((row) => row.authorId !== viewer.id);
  // The author must still belong to the workspace the note was shared with.
  const authors = foreign.length
    ? await prisma.membership.findMany({
        where: { OR: foreign.map((row) => ({ userId: row.authorId, organizationId: row.organizationId! })) },
        select: { userId: true, organizationId: true, user: { select: { name: true } } },
      })
    : [];
  const authorOf = new Map(authors.map((item) => [`${item.userId}:${item.organizationId}`, item.user.name]));
  return {
    workspaces,
    notes: rows.flatMap((row) => {
      const mine = row.authorId === viewer.id;
      const authorName = mine ? viewer.name : authorOf.get(`${row.authorId}:${row.organizationId}`);
      if (!authorName) return [];
      return [
        {
          id: row.id,
          body: row.body,
          format: row.format === "html" ? ("html" as const) : ("text" as const),
          authorName,
          mine,
          pinned: mine && row.pinned,
          sharedWith: row.visibility === "shared" ? row.organization : null,
          versionCount: mine ? row._count.versions : 0,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        },
      ];
    }),
  };
}

const VERSION_EVERY_MS = 10 * 60_000;

/** Creates or autosaves a note. An older copy is kept, at most one per ten minutes. */
export async function saveNote(
  userId: string,
  contactId: string,
  input: { noteId: string | null; body: string; baseUpdatedAt: string | null },
): Promise<Result<{ note: { id: string; updatedAt: string } }>> {
  const body = sanitizeNote(input.body);
  if (!htmlToPlainText(body)) return fail("invalid", "Write something first.");
  if (!input.noteId) {
    const note = await prisma.contactNote.create({ data: { contactId, authorId: userId, body, format: "html" }, select: { id: true, updatedAt: true } });
    await writeAudit({ userId, action: "contact.note.create", targetType: "contact-note", targetId: note.id });
    return { ok: true, note: { id: note.id, updatedAt: note.updatedAt.toISOString() } };
  }
  const note = await prisma.contactNote.findFirst({
    where: { id: input.noteId, contactId, authorId: userId },
    include: { versions: { orderBy: { savedAt: "desc" }, take: 1, select: { savedAt: true } } },
  });
  if (!note) return fail("not-found", "Note not found.");
  if (input.baseUpdatedAt && note.updatedAt.toISOString() !== input.baseUpdatedAt) {
    return fail("conflict", "This note was changed in another window. Reload to see the newer text.");
  }
  if (note.body === body) return { ok: true, note: { id: note.id, updatedAt: note.updatedAt.toISOString() } };
  const keep = !note.versions[0] || Date.now() - note.versions[0].savedAt.getTime() > VERSION_EVERY_MS;
  const now = new Date();
  const saved = await prisma.$transaction(async (tx) => {
    // The condition repeats the check above, for two saves at the same moment.
    const { count } = await tx.contactNote.updateMany({ where: { id: note.id, updatedAt: note.updatedAt }, data: { body, format: "html", updatedAt: now } });
    if (count === 1 && keep) await tx.contactNoteVersion.create({ data: { noteId: note.id, body: note.body, format: note.format } });
    return count === 1;
  }, TX);
  if (!saved) return fail("conflict", "This note was changed in another window. Reload to see the newer text.");
  return { ok: true, note: { id: note.id, updatedAt: now.toISOString() } };
}

export async function setNoteWorkspace(userId: string, contactId: string, noteId: string, organizationId: string | null): Promise<Result> {
  if (organizationId) {
    const membership = await prisma.membership.count({ where: { userId, organizationId, organization: { personal: false } } });
    if (membership === 0) return fail("forbidden", "You're not a member of that workspace.");
  }
  const { count } = await prisma.contactNote.updateMany({
    where: { id: noteId, contactId, authorId: userId },
    data: { visibility: organizationId ? "shared" : "private", organizationId },
  });
  if (count === 0) return fail("not-found", "Note not found.");
  await writeAudit({ userId, action: organizationId ? "contact.note.share" : "contact.note.unshare", targetType: "contact-note", targetId: noteId, organizationId });
  return { ok: true };
}

export async function pinNote(userId: string, contactId: string, noteId: string, pinned: boolean): Promise<Result> {
  const { count } = await prisma.contactNote.updateMany({ where: { id: noteId, contactId, authorId: userId }, data: { pinned } });
  return count === 0 ? fail("not-found", "Note not found.") : { ok: true };
}

export async function deleteNote(userId: string, contactId: string, noteId: string): Promise<Result> {
  const { count } = await prisma.contactNote.deleteMany({ where: { id: noteId, contactId, authorId: userId } });
  if (count === 0) return fail("not-found", "Note not found.");
  await writeAudit({ userId, action: "contact.note.delete", targetType: "contact-note", targetId: noteId });
  return { ok: true };
}

/** Earlier texts of a note, for its author only. */
export async function listNoteVersions(userId: string, contactId: string, noteId: string) {
  const versions = await prisma.contactNoteVersion.findMany({
    where: { noteId, note: { contactId, authorId: userId } },
    orderBy: { savedAt: "desc" },
    take: 30,
  });
  return versions.map((version) => ({ id: version.id, body: version.body, format: version.format === "html" ? ("html" as const) : ("text" as const), savedAt: version.savedAt.toISOString() }));
}
