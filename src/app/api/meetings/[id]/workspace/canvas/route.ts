import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";
import { parseJson } from "@/lib/server/meetings/workspace-dto";

/** GET — the whiteboard with its images. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await resolveWorkspaceAccess(id, await resolveWorkspaceViewer());
    const canvas = await prisma.meetingCanvas.findUnique({
      where: { meetingRecordId: id },
      include: { elements: { where: { deletedAt: null }, select: { dataJson: true } } },
    });
    return NextResponse.json({
      ok: true,
      templateId: canvas?.templateId ?? "blank",
      files: parseJson<Record<string, string>>(canvas?.filesJson ?? "{}", {}),
      elements: canvas?.elements.map((row) => parseJson<unknown>(row.dataJson, null)).filter(Boolean) ?? [],
    });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
