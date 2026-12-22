import { NextResponse } from "next/server";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";
import { applyWorkspaceOp } from "@/lib/server/meetings/workspace-ops";
import { workspaceOpSchema } from "@/lib/workspace/protocol";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * The workspace op endpoint — every durable mutation of the meeting
 * workspace. One zod-validated, permission-checked, audited path; the
 * accepted op + authoritative result is broadcast over SSE to everyone.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  // Generous: canvas/notes ops batch, but bursts stay bounded.
  const limit = rateLimit(`workspace-ops:${clientIp(request)}`, 300, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "rate-limited", message: "Too many changes at once — retry in a moment." },
      { status: 429 },
    );
  }

  const parsed = workspaceOpSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "invalid", message: "That change isn't valid." },
      { status: 400 },
    );
  }

  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const outcome = await applyWorkspaceOp(meetingRecordId, permissions, parsed.data);
    if (!outcome.ok) {
      const status =
        outcome.code === "forbidden" ? 403 : outcome.code === "not-found" ? 404 : outcome.code === "conflict" ? 409 : 400;
      return NextResponse.json(outcome, { status });
    }
    return NextResponse.json(outcome);
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status });
    }
    console.error("workspace op route failed", error);
    return NextResponse.json({ ok: false, message: "The change couldn't be applied." }, { status: 500 });
  }
}
