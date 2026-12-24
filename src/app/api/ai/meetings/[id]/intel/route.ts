import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { prisma } from "@/lib/server/db";
import { AI_STATE_MESSAGE, aiState, type AiState } from "@/lib/server/ai/gateway";
import {
  buildBrief,
  buildCatchup,
  buildSummary,
  loadMeetingIntel,
} from "@/lib/server/ai/meeting-intel";

/**
 * /api/ai/meetings/[id]/intel — the meeting intelligence surface.
 *   GET  → deterministic signals: readiness, suggestions, stored artifacts
 *   POST → { action: "brief" | "summary" | "catchup" } — grounded LLM features
 *
 * Access: session user who is organizer, admitted participant or invitee of
 * the meeting (the AI never widens access). Signed-out guests get a clear
 * unavailable state, not a 500.
 */

/** The organization the meeting belongs to decides too, not only the one the person has open. */
async function meetingAiState(id: string): Promise<AiState> {
  const [state, meeting] = await Promise.all([aiState(), prisma.meetingRecord.findUnique({ where: { id }, select: { organizationId: true } })]);
  return state === "ready" && meeting && !(await getOrgPolicy(meeting.organizationId)).aiEnabled ? "organization-off" : state;
}

const postSchema = z.object({
  action: z.enum(["brief", "summary", "catchup"]),
});

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized", message: "Sign in to use meeting intelligence." }, { status: 401 });
  }
  const { id } = await params;
  const intel = await loadMeetingIntel({ id: user.id, email: user.email, name: user.name }, id);
  if (intel.error) {
    return NextResponse.json({ ok: false, message: "You don't have access to this meeting." }, { status: 403 });
  }
  return NextResponse.json({ ok: true, intel: { ...intel, providerAvailable: (await meetingAiState(id)) === "ready" } });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized", message: "Sign in to use meeting intelligence." }, { status: 401 });
  }
  const { id } = await params;

  const limit = rateLimit(`ai-intel:${user.id}`, 12, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many AI requests — try again in a minute." }, { status: 429 });
  }
  const state = await meetingAiState(id);
  if (state !== "ready") {
    return NextResponse.json(
      { ok: false, code: "ai-unavailable", message: AI_STATE_MESSAGE[state] },
      { status: 503 },
    );
  }
  const budget = await prisma.aiUsageLog.count({
    where: { userId: user.id, createdAt: { gte: startOfDay() } },
  });
  const budgetLimit = Number.parseInt(process.env.AI_DAILY_BUDGET ?? process.env.INBOX_AI_DAILY_BUDGET ?? "200", 10) || 200;
  if (budget >= budgetLimit) {
    return NextResponse.json(
      { ok: false, code: "budget-exhausted", message: "Daily AI request limit reached — it resets tomorrow." },
      { status: 429 },
    );
  }

  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  const sessionUser = { id: user.id, email: user.email, name: user.name };
  if (parsed.data.action === "brief") {
    const result = await buildBrief(sessionUser, id);
    if (result.error) return NextResponse.json({ ok: false, message: "You don't have access to this meeting." }, { status: 403 });
    return NextResponse.json({ ok: true, brief: result.brief, sources: result.sources });
  }
  if (parsed.data.action === "catchup") {
    const result = await buildCatchup(sessionUser, id);
    if (result.error) return NextResponse.json({ ok: false, message: "You don't have access to this meeting." }, { status: 403 });
    return NextResponse.json({ ok: true, catchup: result.catchup, message: result.message, sources: result.sources });
  }
  const result = await buildSummary(sessionUser, id);
  if (result.error) return NextResponse.json({ ok: false, message: "You don't have access to this meeting." }, { status: 403 });
  return NextResponse.json({ ok: true, summary: result.summary });
}

function startOfDay(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
