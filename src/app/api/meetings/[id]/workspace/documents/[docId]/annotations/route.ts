import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";
import { parseJson } from "@/lib/server/meetings/workspace-dto";

/** GET — comments on a document, kept beside the file, which never changes. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  try {
    const { id, docId } = await params;
    const permissions = await resolveWorkspaceAccess(id, await resolveWorkspaceViewer());
    const doc = await prisma.meetingDocument.findFirst({
      where: { id: docId, meetingRecordId: id },
      include: { annotations: { orderBy: { createdAt: "desc" }, take: 200 } },
    });
    if (!doc || (doc.accessLevel === "hosts" && !permissions.isHost)) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
    return NextResponse.json({
      ok: true,
      annotations: doc.annotations.map((row) => ({
        id: row.id,
        page: row.page,
        kind: row.kind,
        authorName: row.authorName,
        text: String(parseJson<{ text?: unknown } | null>(row.dataJson, null)?.text ?? ""),
      })),
    });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
