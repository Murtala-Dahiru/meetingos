import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";
import { subscribeWorkspaceEvents, workspaceEventSeq } from "@/lib/server/meetings/workspace-bus";

export const dynamic = "force-dynamic";

/**
 * The workspace SSE stream — real-time workspace sync that works before,
 * during and after the live video session (no media connection required).
 *
 * Every accepted op and every cursor relay is streamed to all connected
 * participants. Per-viewer visibility is enforced HERE: internal
 * decisions/actions and host-only documents never reach guests. Reconnecting
 * clients pass ?lastEventId= (or the SSE Last-Event-ID header) and receive a
 * replay of what they missed from the in-memory ring before continuing live.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const url = new URL(request.url);
    const lastSeqRaw =
      request.headers.get("last-event-id") ?? url.searchParams.get("lastEventId");
    const lastSeq = lastSeqRaw ? Number.parseInt(lastSeqRaw, 10) : 0;
    const initialSeq = Number.isFinite(lastSeq) && lastSeq > 0 ? lastSeq : 0;

    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (chunk: string) => {
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            // Client went away — the abort handler cleans up.
          }
        };
        send(`retry: 2000\n\n`);
        send(`event: hello\ndata: {"lastSeq":${workspaceEventSeq(meetingRecordId)}}\n\n`);

        unsubscribe = subscribeWorkspaceEvents(meetingRecordId, initialSeq, (event) => {
          // Per-viewer visibility gate — the enforcement point for guests.
          if (event.kind === "op") {
            if (event.visibility === "internal" && !permissions.canSeeInternal) return;
            if (event.visibility === "hosts" && !(permissions.isHost || permissions.isOrganizer)) return;
          }
          send(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`);
        });

        heartbeat = setInterval(() => send(`: keepalive\n\n`), 25_000);

        request.signal.addEventListener("abort", () => {
          unsubscribe?.();
          if (heartbeat) clearInterval(heartbeat);
          try {
            controller.close();
          } catch {
            // Already closed.
          }
        });
      },
      cancel() {
        unsubscribe?.();
        if (heartbeat) clearInterval(heartbeat);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return Response.json({ ok: false, code: error.code, message: error.message }, { status });
    }
    console.error("workspace events failed", error);
    return Response.json({ ok: false, message: "Couldn't open the workspace stream." }, { status: 500 });
  }
}
