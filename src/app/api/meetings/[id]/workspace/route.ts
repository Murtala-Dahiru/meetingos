import { NextResponse } from "next/server";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";
import { loadWorkspaceState } from "@/lib/server/meetings/workspace-state";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * The workspace snapshot — one fetch that bootstraps the entire meeting
 * workspace client (agenda, notes, documents, canvas version, decisions,
 * actions, polls, questions, parking lot, timeline, outcome) with the
 * viewer's permissions and per-viewer visibility already applied.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  const limit = rateLimit(`workspace-state:${clientIp(request)}`, 120, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited" }, { status: 429 });
  }

  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const state = await loadWorkspaceState(meetingRecordId, permissions);
    return NextResponse.json({ ok: true, state });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status });
    }
    console.error("workspace state failed", error);
    return NextResponse.json({ ok: false, message: "Couldn't load the workspace." }, { status: 500 });
  }
}
