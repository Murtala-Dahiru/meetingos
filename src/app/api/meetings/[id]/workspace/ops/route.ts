import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/server/rate-limit";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";
import { applyWorkspaceOp } from "@/lib/server/meetings/workspace-ops";
import { workspaceOpSchema } from "@/lib/workspace/protocol";

const STATUS = { forbidden: 403, "not-found": 404, conflict: 409, invalid: 400 } as const;

/** POST — one change to the workspace: validated, checked, saved, then told to everyone. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const permissions = await resolveWorkspaceAccess(id, await resolveWorkspaceViewer());
    // Counted per person: a whole office can share one address.
    if (!rateLimit(`workspace-ops:${permissions.actorId}`, 300, 60_000).allowed) {
      return NextResponse.json({ ok: false, code: "rate-limited", message: "Too many changes at once. Try again in a moment." }, { status: 429 });
    }
    const parsed = workspaceOpSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false, code: "invalid", message: "That change isn't valid." }, { status: 400 });
    const outcome = await applyWorkspaceOp(id, permissions, parsed.data);
    return NextResponse.json(outcome, { status: outcome.ok ? 200 : STATUS[outcome.code] });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
