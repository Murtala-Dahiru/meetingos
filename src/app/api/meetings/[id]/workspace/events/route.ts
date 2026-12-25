import {
  resolveWorkspaceAccess,
  resolveWorkspaceViewer,
  WorkspaceAccessError,
  workspaceErrorResponse,
} from "@/lib/server/meetings/workspace-access";
import { connectToWorkspace } from "@/lib/server/meetings/workspace-bus";
import { canReceive } from "@/lib/workspace/protocol";

export const dynamic = "force-dynamic";

/** Hosts end a function after a while. Leaving first lets the window connect again without an error. */
export const maxDuration = 300;
const STAY_MS = 285_000;

const RECHECK_MS = 30_000;

/**
 * The live stream of a workspace (server-sent events), open to everyone with
 * access, in or out of the call. What each viewer may see is decided here, and
 * their access is checked again regularly and whenever roles change.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: meetingRecordId } = await params;
  try {
    const viewer = await resolveWorkspaceViewer();
    let permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const encoder = new TextEncoder();
    let stop = () => {};

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true;
        const send = (chunk: string) => {
          if (open) controller.enqueue(encoder.encode(chunk));
        };
        const recheck = () => {
          resolveWorkspaceAccess(meetingRecordId, viewer).then(
            (next) => {
              const changed = JSON.stringify(next) !== JSON.stringify(permissions);
              permissions = next;
              if (changed) send(`data: ${JSON.stringify({ kind: "access", seq: 0, ts: Date.now() })}\n\n`);
              else send(": still here\n\n");
            },
            // A database hiccup is not a reason to cut someone off.
            (error) => (error instanceof WorkspaceAccessError ? stop() : send(": still here\n\n")),
          );
        };
        const disconnect = connectToWorkspace(meetingRecordId, {
          actorId: permissions.actorId,
          deliver: (event) => {
            if (canReceive(event, permissions)) send(`data: ${JSON.stringify(event)}\n\n`);
          },
          recheck,
          close: () => stop(),
        });
        const timer = setInterval(recheck, RECHECK_MS);
        const leave = process.env.VERCEL ? setTimeout(() => stop(), STAY_MS) : undefined;
        stop = () => {
          if (!open) return;
          open = false;
          disconnect();
          clearInterval(timer);
          clearTimeout(leave);
          try {
            controller.close();
          } catch {
            // The browser closed it first.
          }
        };
        request.signal.addEventListener("abort", () => stop());
        send("retry: 2000\n\n");
      },
      cancel: () => stop(),
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
