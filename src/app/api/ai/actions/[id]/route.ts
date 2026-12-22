import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { prisma } from "@/lib/server/db";
import { executeProposal } from "@/lib/server/ai/actions";

/**
 * POST /api/ai/actions/[id] — approve or reject a proposal.
 *
 * approve → server-side re-validation + authorized execution + audit;
 * reject  → marked rejected, nothing executes.
 * The user must own the proposal; the decision is recorded either way.
 */
const schema = z.object({ decision: z.enum(["approve", "reject"]) });

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const limit = rateLimit(`ai-action:${user.id}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  const proposal = await prisma.aiActionProposal.findFirst({
    where: { id, userId: user.id },
  });
  if (!proposal) {
    return NextResponse.json({ ok: false, message: "Proposal not found." }, { status: 404 });
  }
  if (proposal.status !== "proposed") {
    return NextResponse.json(
      { ok: false, message: `This proposal was already ${proposal.status}.` },
      { status: 409 },
    );
  }

  if (parsed.data.decision === "reject") {
    await prisma.aiActionProposal.update({
      where: { id: proposal.id },
      data: { status: "rejected", decidedAt: new Date() },
    });
    await prisma.aiActivity.create({
      data: {
        userId: user.id,
        feature: "action",
        action: "reject",
        detailJson: JSON.stringify({ proposalId: proposal.id, kind: proposal.kind, title: proposal.title }),
      },
    }).catch(() => {});
    return NextResponse.json({ ok: true, status: "rejected" });
  }

  // Approve → execute with fresh validation.
  const result = await executeProposal(
    { id: user.id, email: user.email, name: user.name },
    { id: proposal.id, kind: proposal.kind, payloadJson: proposal.payloadJson },
  );

  const status = result.ok ? "executed" : "failed";
  await prisma.aiActionProposal.update({
    where: { id: proposal.id },
    data: {
      status,
      decidedAt: new Date(),
      executedAt: result.ok ? new Date() : null,
      resultJson: JSON.stringify({ ok: result.ok, message: result.message, targetRef: result.targetRef ?? null }),
      targetRef: result.targetRef ?? "",
    },
  });
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "action",
      action: result.ok ? "execute" : "execute-failed",
      detailJson: JSON.stringify({
        proposalId: proposal.id,
        kind: proposal.kind,
        title: proposal.title,
        result: result.message,
        targetRef: result.targetRef ?? null,
      }),
    },
  }).catch(() => {});

  return NextResponse.json({ ok: result.ok, status, message: result.message, targetRef: result.targetRef ?? null });
}
