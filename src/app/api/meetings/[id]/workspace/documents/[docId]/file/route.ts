import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "@/lib/server/db";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";

/**
 * Authorized document access — the ONLY way stored meeting files are ever
 * served. Host-level documents reject non-hosts with 403, regardless of
 * what the client UI shows.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; docId: string }> },
) {
  const { id: meetingRecordId, docId } = await params;
  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const doc = await prisma.meetingDocument.findFirst({
      where: { id: docId, meetingRecordId },
    });
    if (!doc || !doc.storageKey) {
      return Response.json({ ok: false, code: "not-found" }, { status: 404 });
    }
    if (doc.accessLevel === "hosts" && !(permissions.isHost || permissions.isOrganizer)) {
      return Response.json({ ok: false, code: "forbidden", message: "This document is host-only." }, { status: 403 });
    }
    const bytes = await readFile(join(process.cwd(), doc.storageKey)).catch(() => null);
    if (!bytes) {
      return Response.json({ ok: false, code: "not-found", message: "File missing from storage." }, { status: 404 });
    }
    const disposition = new URL(request.url).searchParams.get("download") === "1" ? "attachment" : "inline";
    const safeName = doc.name.replace(/[^\w.\- ]+/g, "_");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": doc.mimeType || "application/octet-stream",
        "Content-Disposition": `${disposition}; filename="${safeName}"`,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return Response.json({ ok: false, code: error.code }, { status });
    }
    console.error("document file failed", error);
    return Response.json({ ok: false, message: "Couldn't open the file." }, { status: 500 });
  }
}
