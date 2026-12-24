import { after, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { approveBooking } from "@/lib/server/booking/service";
import { applyWorkspaceOp } from "@/lib/server/meetings/workspace-ops";
import { resolveWorkspaceAccess, resolveWorkspaceViewer } from "@/lib/server/meetings/workspace-access";
import { updateFollowUp, confirmFollowUp } from "@/lib/server/inbox/operations";
import type { WorkspaceOp } from "@/lib/workspace/protocol";

/**
 * /api/home/priorities/[key] — update a commitment from Home.
 *
 * Home owns no records: every mutation routes to the canonical writer for
 * the source (workspace ops for meeting actions and decisions, the inbox
 * operations for follow-ups, the booking service for requests), re-checking
 * permissions server-side.
 *
 * key = `<sourceType>:<sourceId>` (the canonical identity from the
 * aggregation services). Never trust client-side flags.
 */

const patchSchema = z.object({
  action: z.enum(["complete", "accept", "reopen", "confirm", "dismiss", "snooze", "reschedule", "approve", "reject"]),
  dueAt: z.string().datetime().nullable().optional(),
  snoozeUntil: z.string().datetime().optional(),
  note: z.string().max(500).optional(),
});

function error(status: number, code: string, message: string) {
  return NextResponse.json({ ok: false, code, message }, { status });
}

export async function PATCH(request: Request, context: { params: Promise<{ key: string }> }) {
  const user = await getSessionUser();
  if (!user) return error(401, "unauthenticated", "Sign in.");

  const limit = rateLimit(`home-priority:${user.id}`, 30, 60_000);
  if (!limit.allowed) return error(429, "rate-limited", "Too many changes at once — retry in a moment.");

  const { key } = await context.params;
  const separator = key.indexOf(":");
  if (separator <= 0) return error(400, "invalid", "Unknown item.");
  const sourceType = key.slice(0, separator);
  const sourceId = key.slice(separator + 1);

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error(400, "invalid", "That change isn't valid.");
  const body = parsed.data;

  // ── Meeting actions: canonical path is the workspace op engine ──────────
  if (sourceType === "meeting-action") {
    const action = await prisma.meetingAction.findUnique({
      where: { id: sourceId },
      select: { id: true, meetingRecordId: true, ownerId: true, visibility: true },
    });
    if (!action) return error(404, "not-found", "Action not found.");

    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(action.meetingRecordId, viewer).catch(() => null);
    if (!permissions) return error(403, "forbidden", "You can't update this action.");

    let op: WorkspaceOp | null = null;
    if (body.action === "complete") {
      op = { type: "action.event", actionId: action.id, kind: "complete", text: body.note ?? "" };
    } else if (body.action === "accept") {
      op = { type: "action.event", actionId: action.id, kind: "accept", text: "" };
    } else if (body.action === "reopen") {
      op = { type: "action.event", actionId: action.id, kind: "reopen", text: body.note ?? "" };
    } else if (body.action === "reschedule") {
      if (!body.dueAt) return error(400, "invalid", "Pick a due date.");
      op = { type: "action.update", actionId: action.id, patch: { dueAt: body.dueAt } };
    } else {
      return error(400, "invalid", "This item doesn't support that change.");
    }

    const outcome = await applyWorkspaceOp(action.meetingRecordId, permissions, op);
    if (!outcome.ok) {
      const status = outcome.code === "forbidden" ? 403 : outcome.code === "not-found" ? 404 : 400;
      return error(status, outcome.code, outcome.message);
    }
    return NextResponse.json({ ok: true });
  }

  // ── Follow-ups: canonical path is the inbox operations layer ────────────
  if (sourceType === "follow-up") {
    const record = await prisma.followUp.findFirst({ where: { id: sourceId, userId: user.id } });
    if (!record) return error(404, "not-found", "Follow-up not found.");

    let outcome: { ok: boolean; code?: string; message?: string };
    switch (body.action) {
      case "confirm":
        outcome = await confirmFollowUp(user.id, sourceId);
        break;
      case "dismiss":
        outcome = await updateFollowUp(user.id, sourceId, { status: "dismissed" });
        break;
      case "complete":
        outcome = await updateFollowUp(user.id, sourceId, {
          status: "done",
          ...(body.note ? { completionNotes: body.note } : {}),
        });
        break;
      case "snooze":
        outcome = await updateFollowUp(user.id, sourceId, {
          status: "snoozed",
          snoozedUntil: body.snoozeUntil ? new Date(body.snoozeUntil) : new Date(Date.now() + 86_400_000),
        });
        break;
      case "reschedule":
        if (!body.dueAt) return error(400, "invalid", "Pick a due date.");
        outcome = await updateFollowUp(user.id, sourceId, { dueAt: new Date(body.dueAt) });
        break;
      default:
        return error(400, "invalid", "This item doesn't support that change.");
    }
    if (!outcome.ok) return error(400, outcome.code ?? "invalid", outcome.message ?? "Could not update.");
    return NextResponse.json({ ok: true });
  }

  // ── Booking requests: canonical path is the booking service ─────────────
  if (sourceType === "booking") {
    if (body.action !== "approve") return error(400, "invalid", "This item doesn't support that change.");
    const outcome = await approveBooking(user.id, sourceId, { later: after });
    return outcome.ok ? NextResponse.json({ ok: true }) : error(400, outcome.code, outcome.message);
  }

  // ── Approvals: canonical path is the decision op engine ─────────────────
  if (sourceType === "approval") {
    const decision = await prisma.meetingDecision.findUnique({
      where: { id: sourceId },
      select: { id: true, meetingRecordId: true },
    });
    if (!decision) return error(404, "not-found", "Decision not found.");
    if (body.action !== "approve" && body.action !== "reject") {
      return error(400, "invalid", "Approvals only support approve or reject.");
    }

    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(decision.meetingRecordId, viewer).catch(() => null);
    if (!permissions) return error(403, "forbidden", "You can't decide this here.");

    const op: WorkspaceOp = {
      type: "decision.approve",
      decisionId: decision.id,
      action: body.action,
      note: body.note ?? "",
    };
    const outcome = await applyWorkspaceOp(decision.meetingRecordId, permissions, op);
    if (!outcome.ok) {
      const status = outcome.code === "forbidden" ? 403 : outcome.code === "not-found" ? 404 : 400;
      return error(status, outcome.code, outcome.message);
    }
    return NextResponse.json({ ok: true });
  }

  return error(400, "invalid", "Unknown item.");
}
