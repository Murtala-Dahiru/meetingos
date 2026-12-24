import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import type { ChatMessageView } from "@/lib/meetings/signals";
import { prisma } from "@/lib/server/db";
import { rateLimit } from "@/lib/server/rate-limit";
import { getRoomAccess, loadMeetingContext, policyAllows } from "@/lib/server/meetings/authorization";
import { sendSignal } from "@/lib/server/meetings/livekit";

/**
 * Meeting chat. A message is stored first, numbered by the server, and then
 * sent into the live room, so what people see live is exactly the record.
 * After the meeting the same thread stays open to the people who were in it.
 */

const PAGE = 200;

const bodySchema = z.object({
  body: z.string().trim().max(1000),
  clientId: z.string().max(64).optional(),
  /** A file the sender has just added to this meeting. */
  documentId: z.string().max(64).optional(),
}).refine((value) => value.body !== "" || value.documentId);

type Row = { id: string; body: string; seq: bigint; createdAt: Date; refType: string | null; refId: string | null; participant: { id: string; name: string; role: string } };
type Attached = NonNullable<ChatMessageView["document"]>;
const toView = (row: Row, documents: ReadonlyMap<string, Attached> = new Map()): ChatMessageView => ({
  id: row.id,
  body: row.body,
  seq: Number(row.seq),
  createdAt: row.createdAt.toISOString(),
  participant: { id: row.participant.id, name: row.participant.name, role: row.participant.role },
  ...(row.refType === "document" && row.refId && documents.has(row.refId) ? { document: documents.get(row.refId) } : {}),
});

/** Files everyone in this meeting may open. One that was removed or limited to hosts is simply not there any more. */
async function filesOf(meetingRecordId: string, ids: string[], uploadedById?: string): Promise<Map<string, Attached>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.meetingDocument.findMany({
    where: { id: { in: ids }, meetingRecordId, kind: "upload", accessLevel: "participants", ...(uploadedById ? { uploadedById } : {}) },
    select: { id: true, name: true, mimeType: true },
  });
  return new Map(rows.map((row) => [row.id, { ...row, url: `/api/meetings/${meetingRecordId}/workspace/documents/${row.id}/file` }]));
}
const include = { participant: { select: { id: true, name: true, role: true } } } as const;

async function store(roomId: string, participantId: string, body: string, documentId: string | null): Promise<Row> {
  for (let attempt = 0; ; attempt++) {
    const last = await prisma.meetingChatMessage.findFirst({
      where: { meetingRoomId: roomId },
      orderBy: { seq: "desc" },
      select: { seq: true },
    });
    try {
      return await prisma.meetingChatMessage.create({
        data: { meetingRoomId: roomId, participantId, body, seq: (last?.seq ?? 0n) + 1n, ...(documentId ? { refType: "document", refId: documentId } : {}) },
        include,
      });
    } catch (error) {
      // Two people sent at the same moment: take the next number.
      const taken = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!taken || attempt >= 8) throw error;
    }
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, code: "invalid", message: "Write a message of up to 1,000 characters." }, { status: 400 });
  }
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx?.room) return NextResponse.json({ ok: false, code: "not-found", message: "Meeting not found." }, { status: 404 });
  const { participant } = await getRoomAccess(ctx);
  const over = ctx.status !== "scheduled";
  if (!participant || (over && !participant.userId)) {
    return NextResponse.json({ ok: false, code: "forbidden", message: "Only people who joined the meeting can write here." }, { status: 403 });
  }
  if (!over && !policyAllows(ctx.accessPolicy?.chatPolicy, participant.role)) {
    return NextResponse.json({ ok: false, code: "forbidden", message: "The host limited who can write in this meeting." }, { status: 403 });
  }
  if (!rateLimit(`meetings-chat:${participant.id}`, 30, 30_000).allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited", message: "You're sending messages too fast." }, { status: 429 });
  }
  const { documentId } = parsed.data;
  // Only the sender's own upload: naming somebody else's file must not reveal it.
  const files = documentId ? await filesOf(ctx.id, [documentId], participant.userId ?? `guest:${participant.id}`) : new Map<string, Attached>();
  if (documentId && !files.has(documentId)) return NextResponse.json({ ok: false, code: "not-found", message: "That file isn't in this meeting." }, { status: 404 });
  const message = toView(await store(ctx.room.id, participant.id, parsed.data.body || files.get(documentId!)!.name, documentId ?? null), files);
  const sent = { ...message, clientId: parsed.data.clientId };
  if (ctx.room.status === "active") await sendSignal(ctx.room.providerRoomId, { kind: "chat", message: sent });
  return NextResponse.json({ ok: true, message: sent });
}

/** Newest page by default; `afterSeq` catches up after a dropped connection. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  const { participant, authority } = await getRoomAccess(ctx);
  if (!participant && !authority) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  const after = new URL(request.url).searchParams.get("afterSeq");
  const afterSeq = after && /^\d{1,15}$/.test(after) ? BigInt(after) : null;
  const rows = ctx.room
    ? await prisma.meetingChatMessage.findMany({
        where: { meetingRoomId: ctx.room.id, ...(afterSeq === null ? {} : { seq: { gt: afterSeq } }) },
        orderBy: { seq: afterSeq === null ? "desc" : "asc" },
        take: PAGE,
        include,
      })
    : [];
  if (afterSeq === null) rows.reverse();
  const canWrite =
    participant !== null &&
    (ctx.status === "scheduled" ? policyAllows(ctx.accessPolicy?.chatPolicy, participant.role) : participant.userId !== null);
  const files = await filesOf(ctx.id, rows.flatMap((row) => (row.refType === "document" && row.refId ? [row.refId] : [])));
  return NextResponse.json({ ok: true, messages: rows.map((row) => toView(row, files)), canWrite });
}
