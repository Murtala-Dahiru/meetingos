import { NextResponse } from "next/server";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";
import { loadWorkspaceState } from "@/lib/server/meetings/workspace-state";

/** GET — the whole workspace as this viewer may see it. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!rateLimit(`workspace-state:${clientIp(request)}`, 300, 60_000).allowed) {
      return NextResponse.json({ ok: false, code: "rate-limited" }, { status: 429 });
    }
    const permissions = await resolveWorkspaceAccess(id, await resolveWorkspaceViewer());
    return NextResponse.json({ ok: true, state: await loadWorkspaceState(id, permissions) });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
