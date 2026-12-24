import { prisma } from "@/lib/server/db";
import { canPreview, serveFile } from "@/lib/server/meetings/files";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";

/** GET — the only way a meeting's file is served: to people who may see it. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  try {
    const { id, docId } = await params;
    const permissions = await resolveWorkspaceAccess(id, await resolveWorkspaceViewer());
    const doc = await prisma.meetingDocument.findFirst({ where: { id: docId, meetingRecordId: id, kind: "upload" } });
    // Not told apart, so a hidden document stays hidden.
    if (!doc || (doc.accessLevel === "hosts" && !permissions.isHost)) {
      return Response.json({ ok: false, code: "not-found", message: "Document not found." }, { status: 404 });
    }
    const download = new URL(request.url).searchParams.get("download") === "1";
    return serveFile(request, "meeting-documents", doc.storageKey, {
      mimeType: doc.mimeType,
      fileName: doc.name,
      inline: !download && canPreview(doc.mimeType),
    });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
