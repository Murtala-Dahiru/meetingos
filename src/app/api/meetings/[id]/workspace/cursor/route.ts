import { NextResponse } from "next/server";
import { z } from "zod";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";
import { publishWorkspaceEvent } from "@/lib/server/meetings/workspace-bus";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * Ephemeral canvas presence relay — participant cursors and viewports.
 * Nothing is persisted; the payload is relayed over SSE only. Rate limited
 * well above the client's 8/s throttle.
 */
const bodySchema = z.object({
  x: z.number(),
  y: z.number(),
  scrollX: z.number().optional(),
  scrollY: z.number().optional(),
  zoom: z.number().positive().max(40).optional(),
  selectedIds: z.array(z.string().max(64)).max(50).optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  const limit = rateLimit(`workspace-cursor:${clientIp(request)}`, 1200, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited" }, { status: 429 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, code: "invalid" }, { status: 400 });
  }
  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    publishWorkspaceEvent(meetingRecordId, {
      kind: "presence",
      actorId: permissions.actorId,
      actorName: permissions.actorName,
      presence: { type: "cursor", ...parsed.data },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      return NextResponse.json({ ok: false, code: error.code }, { status: 403 });
    }
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
