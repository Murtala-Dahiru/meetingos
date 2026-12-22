import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";

/**
 * Document annotations — page-anchored highlights/comments/ink stored as
 * structured data beside the file (the original upload is never modified).
 * Host-level documents reject non-hosts.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; docId: string }> },
) {
  const { id: meetingRecordId, docId } = await params;
  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const doc = await prisma.meetingDocument.findFirst({ where: { id: docId, meetingRecordId } });
    if (!doc) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
    if (doc.accessLevel === "hosts" && !(permissions.isHost || permissions.isOrganizer)) {
      return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
    }
    const rows = await prisma.meetingDocAnnotation.findMany({
      where: { documentId: docId },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return NextResponse.json({
      ok: true,
      annotations: rows.map((row) => {
        let text = "";
        try {
          text = (JSON.parse(row.dataJson) as { text?: string }).text ?? "";
        } catch {
          text = "";
        }
        return {
          id: row.id,
          page: row.page,
          kind: row.kind,
          authorName: row.authorName,
          text,
        };
      }),
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return NextResponse.json({ ok: false, code: error.code }, { status });
    }
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
