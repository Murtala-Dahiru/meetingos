import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/server/rate-limit";
import { cleanFileName, deleteFile, documentType, MAX_DOCUMENT_BYTES, saveFile } from "@/lib/server/meetings/files";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";
import { publishUploadedDocument } from "@/lib/server/meetings/workspace-ops";

const fail = (code: string, message: string, status: number) => NextResponse.json({ ok: false, code, message }, { status });

/** POST — attaches a file. Its type is read from the file, not from what the browser says. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const permissions = await resolveWorkspaceAccess(id, await resolveWorkspaceViewer());
    if (!permissions.canAddDocuments) return fail("forbidden", "You can't add documents here.", 403);
    if (!rateLimit(`workspace-upload:${permissions.actorId}`, 20, 10 * 60_000).allowed) {
      return fail("rate-limited", "Too many uploads. Try again in a few minutes.", 429);
    }
    const tooLarge = () => fail("too-large", "Files can be up to 25 MB.", 413);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_DOCUMENT_BYTES + 100_000) return tooLarge();
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || file.size === 0) return fail("invalid", "Choose a file that isn't empty.", 400);
    if (file.size > MAX_DOCUMENT_BYTES) return tooLarge();
    const name = cleanFileName(file.name);
    const type = documentType(name, new Uint8Array(await file.slice(0, 512).arrayBuffer()));
    if (!type) return fail("invalid", "This file type isn't supported. Use PDF, Office, image or text files.", 415);
    const accessLevel = form?.get("accessLevel") === "hosts" ? "hosts" : "participants";
    const agendaItemId = String(form?.get("agendaItemId") ?? "") || null;

    const stored = await saveFile("meeting-documents", file, type.extension);
    let saved = false;
    try {
      const outcome = await publishUploadedDocument(id, permissions, {
        name,
        accessLevel,
        agendaItemId,
        file: { storageKey: stored.name, mimeType: type.mimeType, bytes: stored.bytes },
      });
      saved = outcome.ok;
      return NextResponse.json(outcome, { status: outcome.ok ? 200 : outcome.code === "forbidden" ? 403 : 400 });
    } finally {
      if (!saved) await deleteFile("meeting-documents", stored.name);
    }
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
