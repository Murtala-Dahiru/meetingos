import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";
import { parseJson } from "@/lib/server/meetings/workspace-dto";

/** GET — saved versions of the shared notes, or of the caller's own private ones. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const permissions = await resolveWorkspaceAccess(id, await resolveWorkspaceViewer());
    if (permissions.isGuest) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
    const isPrivate = new URL(request.url).searchParams.get("visibility") === "private";
    const snapshots = await prisma.meetingNoteSnapshot.findMany({
      where: { doc: { meetingRecordId: id, ...(isPrivate ? { visibility: "private", ownerId: permissions.actorId } : { visibility: "shared" }) } },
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
        blocks: parseJson<unknown[]>(snapshot.blocksJson, []).length,
      })),
    });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
