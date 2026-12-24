import type { Prisma } from "@prisma/client";
import type { MailRow } from "@/lib/home/model";
import { PRIORITY_THRESHOLD } from "@/lib/inbox/model";
import { prisma } from "@/lib/server/db";

/**
 * The mail Home mentions. What is important, muted, snoozed or archived is
 * decided by the Inbox; the conditions must match `viewWhere` there.
 */

/** Signals that somebody waits for an answer. */
const WAITING = ["direct-question", "unanswered-request", "awaiting-reply"];

export interface HomeMail {
  rows: MailRow[];
  unread: number;
  connected: boolean;
  problem: string | null;
}

export async function homeMail(userId: string, now: Date): Promise<HomeMail> {
  const active = { userId, archivedAt: null, OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] } satisfies Prisma.InboxStateWhereInput;
  const important: Prisma.ConversationWhereInput = {
    inboxStates: {
      some: { ...active, isRead: false, AND: [{ OR: [{ priorityOverride: "boost" }, { priorityOverride: null, conversation: { priorityScore: { gte: PRIORITY_THRESHOLD } } }] }] },
    },
  };
  const select = {
    id: true, subject: true, senderName: true, senderEmail: true, snippet: true, lastMessageAt: true, priorityScore: true,
    inboxStates: { where: { userId }, select: { isRead: true, priorityOverride: true } },
    prioritySignals: { select: { kind: true, detail: true }, orderBy: { weight: "desc" } },
  } satisfies Prisma.ConversationSelect;
  const latest = { select, orderBy: { lastMessageAt: "desc" }, take: 8 } satisfies Prisma.ConversationFindManyArgs;

  const [first, recent, unread, accounts] = await Promise.all([
    prisma.conversation.findMany({ where: { userId, folder: "inbox", ...important }, ...latest }),
    prisma.conversation.findMany({ where: { userId, folder: "inbox", inboxStates: { some: active } }, ...latest }),
    prisma.inboxState.count({ where: { ...active, isRead: false } }),
    prisma.connectedAccount.findMany({ where: { userId, status: { not: "disconnected" } }, select: { emailAddress: true, status: true } }),
  ]);
  const broken = accounts.filter((account) => account.status === "needs-reconnect" || account.status === "error");
  return {
    rows: [...new Map([...first, ...recent].map((row) => [row.id, row])).values()].map((row) => {
      const state = row.inboxStates[0];
      const waiting = row.prioritySignals.find((signal) => WAITING.includes(signal.kind));
      return {
        id: row.id,
        subject: row.subject.trim() || "No subject",
        sender: row.senderName || row.senderEmail,
        preview: row.snippet,
        at: row.lastMessageAt.toISOString(),
        unread: state ? !state.isRead : false,
        important: state?.priorityOverride === "boost" || (state?.priorityOverride !== "mute" && row.priorityScore >= PRIORITY_THRESHOLD),
        awaitsReply: waiting !== undefined,
        because: waiting?.detail ?? null,
      };
    }),
    unread,
    connected: accounts.length > 0,
    problem: broken.length === 0 ? null : broken.length === 1 ? broken[0]!.emailAddress : `${broken.length} mail accounts`,
  };
}
