import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";

/**
 * Canvas elements — the full board for one meeting. Guests may view/edit
 * the shared canvas (spec: guest experience), so access follows the
 * workspace rules rather than host-only gating.
 */
function parseFiles(raw: string): Record<string, string> {
  try {
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  try {
    const viewer = await resolveWorkspaceViewer();
    await resolveWorkspaceAccess(meetingRecordId, viewer);
    const canvas = await prisma.meetingCanvas.findUnique({ where: { meetingRecordId } });
    if (!canvas) {
      return NextResponse.json({ ok: true, elements: [], version: 0, templateId: "blank", files: {} });
    }
    const rows = await prisma.meetingCanvasElement.findMany({
      where: { canvasId: canvas.id, deletedAt: null },
    });
    return NextResponse.json({
      ok: true,
      version: canvas.version,
      templateId: canvas.templateId,
      files: parseFiles(canvas.filesJson),
      elements: rows.map((row) => ({
        elementId: row.elementId,
        version: row.version,
        data: JSON.parse(row.dataJson) as unknown,
      })),
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return NextResponse.json({ ok: false, code: error.code }, { status });
    }
    console.error("canvas load failed", error);
    return NextResponse.json({ ok: false, message: "Couldn't load the canvas." }, { status: 500 });
  }
}
