import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";

/**
 * Note snapshot metadata — powers version history. Private docs serve only
 * their owner's snapshots; guests never see any.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const visibility =
      new URL(_request.url).searchParams.get("visibility") === "private" ? "private" : "shared";
    if (visibility === "private" && permissions.isGuest) {
      return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
    }
    const doc = await prisma.meetingNoteDoc.findFirst({
      where:
        visibility === "shared"
          ? { meetingRecordId, visibility: "shared" }
          : { meetingRecordId, visibility: "private", ownerId: permissions.actorId },
    });
    if (!doc) return NextResponse.json({ ok: true, snapshots: [] });
    const snapshots = await prisma.meetingNoteSnapshot.findMany({
      where: { docId: doc.id },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({
      ok: true,
      snapshots: snapshots.map((snapshot) => ({
        id: snapshot.id,
        label: snapshot.label,
        savedByName: snapshot.savedByName,
        createdAt: snapshot.createdAt.toISOString(),
        blocks: (JSON.parse(snapshot.blocksJson) as unknown[]).length,
      })),
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return NextResponse.json({ ok: false, code: error.code }, { status });
    }
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
