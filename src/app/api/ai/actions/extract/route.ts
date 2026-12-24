import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { prisma } from "@/lib/server/db";
import { AI_STATE_MESSAGE, aiState, runLlm } from "@/lib/server/ai/gateway";
import { EXTRACTION_SYSTEM } from "@/lib/server/ai/prompts";
import { PROPOSAL_KINDS, persistProposals, type ProposalKind, type ProposalPayload } from "@/lib/server/ai/actions";

/**
 * POST /api/ai/actions/extract — turn the latest Copilot exchange into
 * structured, human-approved action proposals.
 *
 * The model only PROPOSES typed JSON; validation and access checks happen in
 * validateProposal() before anything is stored, and again at execution.
 */
const schema = z.object({ conversationId: z.string().min(1) });

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const limit = rateLimit(`ai-extract:${user.id}`, 8, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests — try again shortly." }, { status: 429 });
  }
  const state = await aiState();
  if (state !== "ready") {
    return NextResponse.json(
      { ok: false, code: "ai-unavailable", message: AI_STATE_MESSAGE[state] },
      { status: 503 },
    );
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  const conversation = await prisma.aiConversation.findFirst({
    where: { id: parsed.data.conversationId, userId: user.id },
    include: { messages: { orderBy: { createdAt: "desc" }, take: 4 } },
  });
  if (!conversation) {
    return NextResponse.json({ ok: false, message: "Conversation not found." }, { status: 404 });
  }

  // Latest exchange: the last assistant message and the user question before it.
  const lastAssistant = conversation.messages.find((m) => m.role === "assistant");
  const lastUser = conversation.messages.find((m) => m.role === "user");
  if (!lastAssistant || !lastUser) {
    return NextResponse.json({ ok: false, message: "Nothing to extract from yet." }, { status: 400 });
  }

  // Source metadata gives the model the legitimate meetingRecordIds only.
  const citations = safeJson(lastAssistant.citationsJson) as {
    sourceType: string;
    sourceId: string;
    meetingRecordId?: string | null;
    title: string;
    label: string;
  }[];
  const meetingIds = [...new Set(citations.map((c) => c.meetingRecordId).filter((id): id is string => !!id))];

  const result = await runLlm({
    system: EXTRACTION_SYSTEM,
    user: `Allowed meetingRecordIds (use only these): ${JSON.stringify(meetingIds)}\n\nUser question: ${lastUser.content.slice(0, 1500)}\n\nCopilot answer: ${lastAssistant.content.slice(0, 3000)}`,
    timeoutMs: 45_000,
  }).catch(() => null);

  if (!result) {
    return NextResponse.json({ ok: false, message: "The extraction request failed. Please try again." }, { status: 502 });
  }

  let candidates: { kind: ProposalKind; payload: ProposalPayload }[] = [];
  const parsedJson: unknown[] | null = parseJsonArrayLoose(result.text);
  if (parsedJson === null) {
    return NextResponse.json({ ok: true, proposals: [], message: "No actionable proposals found." });
  }
  // The model may nest fields under "payload" or flatten them alongside
  // "kind" — normalize both shapes before validation.
  candidates = parsedJson
    .filter((item) => !!item && typeof item === "object")
    .flatMap((item) => {
      const record = item as Record<string, unknown>;
      if (typeof record.kind !== "string" || !(PROPOSAL_KINDS as string[]).includes(record.kind)) {
        return [];
      }
      const payload =
        record.payload && typeof record.payload === "object"
          ? (record.payload as ProposalPayload)
          : ({ ...record, kind: undefined } as ProposalPayload);
      return [{ kind: record.kind as ProposalKind, payload }];
    });

  const saved = await persistProposals(
    { id: user.id, email: user.email, name: user.name },
    conversation.id,
    candidates,
  );

  return NextResponse.json({
    ok: true,
    proposals: saved.map((p) => ({
      id: p.proposalId,
      kind: p.kind,
      title: p.title,
      description: p.description,
    })),
  });
}

function safeJson(text: string): unknown[] {
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Tolerant JSON-array extraction: strips code fences and stray prose. */
function parseJsonArrayLoose(text: string): unknown[] | null {
  const cleaned = text.replace(/```(?:json)?/g, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
