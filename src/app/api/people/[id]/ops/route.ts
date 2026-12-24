import { prisma } from "@/lib/server/db";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, WorkspaceAccessError } from "@/lib/server/meetings/workspace-access";
import { applyWorkspaceOp } from "@/lib/server/meetings/workspace-ops";
import { applyRelationOp } from "@/lib/server/people/contacts";
import { createContactFollowUp } from "@/lib/server/people/followups";
import { readBody, refuse, reply, signedIn } from "@/lib/server/people/http";
import { contactOpSchema } from "@/lib/server/people/model";
import { deleteNote, pinNote, saveNote, setNoteWorkspace } from "@/lib/server/people/notes";
import { workspaceOpSchema } from "@/lib/workspace/protocol";

/** Changes to what hangs on one of the user's own contacts. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, denied } = await signedIn("people-ops", 120);
  if (denied) return denied;
  const contact = await prisma.contact.findFirst({ where: { id: (await params).id, userId: user.id }, select: { id: true, emailAddress: true, mergedIntoId: true } });
  if (!contact) return refuse(404, "Contact not found.", "not-found");
  // A merged record only waits for a possible undo.
  if (contact.mergedIntoId) return refuse(409, "This person was merged into another one.", "conflict");
  const body = await readBody(request, contactOpSchema);
  if (body.denied) return body.denied;
  const op = body.data;
  switch (op.op) {
    case "save-note":
      return reply(await saveNote(user.id, contact.id, op));
    case "note-visibility":
      return reply(await setNoteWorkspace(user.id, contact.id, op.noteId, op.organizationId));
    case "pin-note":
      return reply(await pinNote(user.id, contact.id, op.noteId, op.value));
    case "delete-note":
      return reply(await deleteNote(user.id, contact.id, op.noteId));
    case "add-follow-up":
      return reply(await createContactFollowUp(user.id, contact.id, op));
    case "action-status": {
      // The meeting decides who may do this, not the contact.
      try {
        const permissions = await resolveWorkspaceAccess(op.meetingId, await resolveWorkspaceViewer());
        const change = workspaceOpSchema.parse({ type: "action.event", actionId: op.actionId, kind: op.done ? "complete" : "reopen", text: "" });
        const result = await applyWorkspaceOp(op.meetingId, permissions, change);
        return result.ok ? reply({ ok: true }) : reply({ ok: false, code: result.code, message: result.message });
      } catch (error) {
        if (error instanceof WorkspaceAccessError) return refuse(error.code === "not-found" ? 404 : 403, error.message, error.code);
        throw error;
      }
    }
    default:
      return reply(await applyRelationOp(user.id, contact, op));
  }
}
