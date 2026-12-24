import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/server/rate-limit";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse } from "@/lib/server/meetings/workspace-access";
import { publishWorkspaceEvent } from "@/lib/server/meetings/workspace-bus";
import type { WorkspacePermissions } from "@/lib/workspace/protocol";

const coordinate = z.number().finite().min(-1e7).max(1e7);
const bodySchema = z.object({
  x: coordinate,
  y: coordinate,
  scrollX: coordinate.optional(),
  scrollY: coordinate.optional(),
  zoom: z.number().positive().max(40).optional(),
});

// Pointers move many times a second. The right to be here is looked up once
// and kept briefly; a cursor shows nothing that needs a stricter check.
const KEEP_MS = 10_000;
const known = new Map<string, { until: number; permissions: WorkspacePermissions }>();

/** POST — where the caller points on the whiteboard. Passed on, never stored. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const viewer = await resolveWorkspaceViewer();
    const key = `${id}:${viewer.userId ?? viewer.guestKey ?? "-"}`;
    const now = Date.now();
    let entry = known.get(key);
    if (!entry || entry.until < now) {
      entry = { until: now + KEEP_MS, permissions: await resolveWorkspaceAccess(id, viewer) };
      if (known.size > 2000) for (const [old, value] of known) if (value.until < now) known.delete(old);
      known.set(key, entry);
    }
    const { actorId, actorName } = entry.permissions;
    if (!rateLimit(`workspace-cursor:${actorId}`, 900, 60_000).allowed) return NextResponse.json({ ok: false }, { status: 429 });
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false, code: "invalid" }, { status: 400 });
    publishWorkspaceEvent(id, { kind: "presence", actorId, actorName, presence: { type: "cursor", ...parsed.data } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
