import { prisma } from "@/lib/server/db";
import type { InboxSnapshot } from "@/lib/inbox/contracts";
import {
  PRIORITY_THRESHOLD,
  type AccountView,
  type ContactView,
  type ConversationDetail,
  type ConversationListItem,
  type DraftView,
  type FollowUpView,
  type InboxViewId,
  type MessageView,
  type PriorityReasonView,
  type ProviderId,
} from "@/lib/inbox/model";

/**
 * The inbox read layer. Every query starts from `userId` — authorization is
 * the WHERE clause, never an afterthought (Part 8).
 *
 * Scale note: lists and counts are computed over the user's conversations in
 * one pass (fine for realistic mailbox sizes in this environment). A large
 * deployment should denormalize priority scores and counts — the model keeps
 * that door open via PrioritySignal rows.
 */

export interface InboxListParams {
  view: InboxViewId;
  accountId?: string | null;
  q?: string | null;
  hasAttachment?: boolean;
  unreadOnly?: boolean;
  starredOnly?: boolean;
  contactEmail?: string | null;
  from?: Date | null;
  to?: Date | null;
  page?: number;
}

export interface InboxData {
  accounts: AccountView[];
  counts: Record<InboxViewId, number>;
  list: ConversationListItem[];
  totalForView: number;
  page: number;
  hasMore: boolean;
  drafts: DraftView[];
  followUps: FollowUpView[];
}

const PAGE_SIZE = 40;

/* ─── Mapping helpers ─────────────────────────────────────────────────────── */

export async function accountToView(account: {
  id: string;
  provider: string;
  emailAddress: string;
  displayName: string;
  status: string;
  isDevelopment: boolean;
  lastSyncAt: Date | null;
  lastSyncError: string | null;
}): Promise<AccountView> {
  const [unreadCount, conversationCount] = await Promise.all([
    prisma.conversation.count({
      where: {
        connectedAccountId: account.id,
        inboxStates: { some: { isRead: false } },
      },
    }),
    prisma.conversation.count({ where: { connectedAccountId: account.id } }),
  ]);
  return {
    id: account.id,
    provider: account.provider as ProviderId,
    emailAddress: account.emailAddress,
    displayName: account.displayName,
    status: account.status as AccountView["status"],
    isDevelopment: account.isDevelopment,
    lastSyncAt: account.lastSyncAt?.toISOString() ?? null,
    lastSyncError: account.lastSyncError,
    unreadCount,
    conversationCount,
  };
}

interface RowBundle {
  conversation: {
    id: string;
    subject: string;
    snippet: string;
    senderName: string;
    senderEmail: string;
    provider: string;
    connectedAccountId: string;
    folder: string;
    hasAttachments: boolean;
    lastMessageAt: Date;
    messageCount: number;
  };
  isRead: boolean;
  isStarred: boolean;
  archivedAt: Date | null;
  snoozedUntil: Date | null;
  priorityOverride: string | null;
  signals: { kind: string; weight: number; detail: string }[];
  openFollowUps: number;
  suggestedFollowUps: number;
  hasAiSummary: boolean;
  matchContext?: string;
}

function priorityScore(bundle: Omit<RowBundle, "matchContext">): number {
  if (bundle.priorityOverride === "mute") return 0;
  const base = bundle.signals.reduce((total, signal) => total + signal.weight, 0);
  return bundle.priorityOverride === "boost" ? base + 100 : base;
}

function toListItem(bundle: RowBundle): ConversationListItem {
  const score = priorityScore(bundle);
  const reasons: PriorityReasonView[] = bundle.signals.map((signal) => ({
    kind: signal.kind as PriorityReasonView["kind"],
    detail: signal.detail,
  }));
  return {
    id: bundle.conversation.id,
    subject: bundle.conversation.subject,
    snippet: bundle.conversation.snippet,
    senderName: bundle.conversation.senderName,
    senderEmail: bundle.conversation.senderEmail,
    provider: bundle.conversation.provider as ProviderId,
    accountId: bundle.conversation.connectedAccountId,
    folder: bundle.conversation.folder as "inbox" | "sent",
    isRead: bundle.isRead,
    isStarred: bundle.isStarred,
    isArchived: Boolean(bundle.archivedAt),
    hasAttachments: bundle.conversation.hasAttachments,
    priorityScore: score,
    priorityReasons: reasons,
    isPriority: score >= PRIORITY_THRESHOLD,
    priorityOverride: (bundle.priorityOverride as "boost" | "mute" | null) ?? null,
    lastMessageAt: bundle.conversation.lastMessageAt.toISOString(),
    messageCount: bundle.conversation.messageCount,
    openFollowUps: bundle.openFollowUps,
    suggestedFollowUps: bundle.suggestedFollowUps,
  };
}

/* ─── Main inbox read ─────────────────────────────────────────────────────── */

export async function getInboxData(userId: string, params: InboxListParams): Promise<InboxData> {
  const now = new Date();
  const page = Math.max(1, params.page ?? 1);

  const [accounts, conversations, drafts, followUpRecords] = await Promise.all([
    prisma.connectedAccount.findMany({
      where: { userId, status: { not: "disconnected" } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.conversation.findMany({
      where: { userId },
      include: {
        inboxStates: { where: { userId } },
        prioritySignals: true,
      },
      orderBy: { lastMessageAt: "desc" },
    }),
    prisma.draft.findMany({
      where: { userId, state: { in: ["draft", "scheduled"] } },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.followUp.findMany({
      where: { userId, status: { in: ["open", "snoozed"] } },
      orderBy: [{ dueAt: "asc" }],
      include: { conversation: { select: { subject: true } } },
    }),
  ]);

  // Follow-up and AI-summary presence per conversation.
  const openByConversation = new Map<string, number>();
  const suggestedByConversation = new Map<string, number>();
  for (const record of followUpRecords) {
    if (!record.conversationId) continue;
    if (record.origin === "ai-suggested") {
      suggestedByConversation.set(record.conversationId, (suggestedByConversation.get(record.conversationId) ?? 0) + 1);
    } else {
      openByConversation.set(record.conversationId, (openByConversation.get(record.conversationId) ?? 0) + 1);
    }
  }
  const summarizedConversationIds = new Set(
    (await prisma.aISummary.findMany({
      where: { conversation: { userId }, kind: "short" },
      select: { conversationId: true },
    })).map((summary) => summary.conversationId),
  );

  // Message-body search: match first, then filter the conversation bundles.
  const q = params.q?.trim() ?? "";
  const bodyMatchConversationIds: Set<string> = new Set();
  const bodyMatchContext = new Map<string, string>();
  if (q.length >= 2) {
    const matches = await prisma.message.findMany({
      where: {
        conversation: { userId },
        OR: [{ bodyPlain: { contains: q, mode: "insensitive" } }],
      },
      select: { conversationId: true, bodyPlain: true, sentAt: true },
      orderBy: { sentAt: "desc" },
      take: 200,
    });
    for (const match of matches) {
      if (!bodyMatchContext.has(match.conversationId)) {
        bodyMatchContext.set(match.conversationId, extractContext(match.bodyPlain, q));
      }
      bodyMatchConversationIds.add(match.conversationId);
    }
  }

  const bundles: RowBundle[] = conversations.map((conversation) => {
    const state = conversation.inboxStates[0];
    const bundle: RowBundle = {
      conversation,
      isRead: state?.isRead ?? false,
      isStarred: state?.isStarred ?? false,
      archivedAt: state?.archivedAt ?? null,
      snoozedUntil: state?.snoozedUntil ?? null,
      priorityOverride: state?.priorityOverride ?? null,
      signals: conversation.prioritySignals.map((signal) => ({
        kind: signal.kind,
        weight: signal.weight,
        detail: signal.detail,
      })),
      openFollowUps: openByConversation.get(conversation.id) ?? 0,
      suggestedFollowUps: suggestedByConversation.get(conversation.id) ?? 0,
      hasAiSummary: summarizedConversationIds.has(conversation.id),
    };
    return bundle;
  });

  /* View counts (pre-filter). */
  const draftCount = drafts.filter((draft) => draft.state === "draft").length;
  const scheduledCount = drafts.filter((draft) => draft.state === "scheduled").length;
  const counts: Record<InboxViewId, number> = {
    all: bundles.filter((b) => !b.archivedAt && !activeSnooze(b, now)).length,
    priority: bundles.filter(
      (b) => !b.archivedAt && priorityScore(b) >= PRIORITY_THRESHOLD,
    ).length,
    unread: bundles.filter((b) => !b.archivedAt && !b.isRead).length,
    starred: bundles.filter((b) => !b.archivedAt && b.isStarred).length,
    drafts: draftCount,
    sent: bundles.filter((b) => b.conversation.folder === "sent" && !b.archivedAt).length,
    scheduled: scheduledCount,
    snoozed: bundles.filter((b) => activeSnooze(b, now)).length,
    archived: bundles.filter((b) => b.archivedAt).length,
    "follow-ups": followUpRecords.length,
  };

  /* View filter. */
  let viewBundles = bundles.filter((bundle) => {
    switch (params.view) {
      case "all":
        return !bundle.archivedAt && !activeSnooze(bundle, now);
      case "priority":
        return !bundle.archivedAt && priorityScore(bundle) >= PRIORITY_THRESHOLD;
      case "unread":
        return !bundle.archivedAt && !bundle.isRead;
      case "starred":
        return !bundle.archivedAt && bundle.isStarred;
      case "sent":
        return bundle.conversation.folder === "sent" && !bundle.archivedAt;
      case "snoozed":
        return activeSnooze(bundle, now);
      case "archived":
        return Boolean(bundle.archivedAt);
      default:
        return true;
    }
  });

  /* Search + filters (Part 5). */
  if (params.accountId) {
    viewBundles = viewBundles.filter((bundle) => bundle.conversation.connectedAccountId === params.accountId);
  }
  if (params.hasAttachment) {
    viewBundles = viewBundles.filter((bundle) => bundle.conversation.hasAttachments);
  }
  if (params.unreadOnly) {
    viewBundles = viewBundles.filter((bundle) => !bundle.isRead);
  }
  if (params.starredOnly) {
    viewBundles = viewBundles.filter((bundle) => bundle.isStarred);
  }
  if (params.contactEmail) {
    const email = params.contactEmail.toLowerCase();
    viewBundles = viewBundles.filter((bundle) => bundle.conversation.senderEmail.toLowerCase() === email);
  }
  if (params.from) {
    viewBundles = viewBundles.filter((bundle) => bundle.conversation.lastMessageAt >= params.from!);
  }
  if (params.to) {
    viewBundles = viewBundles.filter((bundle) => bundle.conversation.lastMessageAt <= params.to!);
  }
  if (q.length >= 2) {
    const lower = q.toLowerCase();
    viewBundles = viewBundles.filter((bundle) => {
      const direct =
        bundle.conversation.subject.toLowerCase().includes(lower) ||
        bundle.conversation.snippet.toLowerCase().includes(lower) ||
        bundle.conversation.senderName.toLowerCase().includes(lower) ||
        bundle.conversation.senderEmail.toLowerCase().includes(lower);
      const body = bodyMatchConversationIds.has(bundle.conversation.id);
      if (body) {
        bundle.matchContext = bodyMatchContext.get(bundle.conversation.id);
      } else if (direct) {
        bundle.matchContext = bundle.conversation.snippet;
      }
      return direct || body;
    });
  }

  const totalForView = viewBundles.length;
  const paged = viewBundles.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return {
    accounts: await Promise.all(accounts.map((account) => accountToView(account))),
    counts,
    list: paged.map((bundle) => toListItem(bundle)),
    totalForView,
    page,
    hasMore: page * PAGE_SIZE < totalForView,
    drafts: drafts
      .filter((draft) => (params.view === "scheduled" ? draft.state === "scheduled" : draft.state === "draft"))
      .map((draft) => draftToView(draft)),
    followUps: followUpRecords.map((record) => followUpToView(record)),
  };
}

function activeSnooze(bundle: { snoozedUntil: Date | null }, now: Date): boolean {
  return Boolean(bundle.snoozedUntil && bundle.snoozedUntil > now);
}

function extractContext(body: string, query: string, radius = 60): string {
  const index = body.toLowerCase().indexOf(query.toLowerCase());
  if (index === -1) return body.replace(/\s+/g, " ").trim().slice(0, radius * 2);
  const start = Math.max(0, index - radius);
  const end = Math.min(body.length, index + query.length + radius);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < body.length ? "…" : "";
  return `${prefix}${body.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

export function draftToView(draft: {
  id: string;
  subject: string;
  toAddresses: string;
  ccAddresses: string;
  bccAddresses: string;
  bodyPlain: string;
  state: string;
  composeKind: string;
  conversationId: string | null;
  updatedAt: Date;
  scheduledAt: Date | null;
}): DraftView {
  return {
    id: draft.id,
    subject: draft.subject,
    to: safeParseList(draft.toAddresses),
    cc: safeParseList(draft.ccAddresses),
    bcc: safeParseList(draft.bccAddresses),
    bodyPlain: draft.bodyPlain,
    state: draft.state as DraftView["state"],
    composeKind: draft.composeKind as DraftView["composeKind"],
    conversationId: draft.conversationId,
    updatedAt: draft.updatedAt.toISOString(),
    scheduledAt: draft.scheduledAt?.toISOString() ?? null,
  };
}

function safeParseList(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function followUpToView(record: {
  id: string;
  origin: string;
  title: string;
  detail: string | null;
  dueAt: Date | null;
  status: string;
  conversationId: string | null;
  conversation?: { subject: string } | null;
}): FollowUpView {
  return {
    id: record.id,
    origin: record.origin as FollowUpView["origin"],
    title: record.title,
    detail: record.detail,
    dueAt: record.dueAt?.toISOString() ?? null,
    status: record.status as FollowUpView["status"],
    conversationId: record.conversationId,
    conversationSubject: record.conversation?.subject ?? null,
  };
}

/* ─── Conversation detail (reader) ────────────────────────────────────────── */

export async function getConversationDetail(
  userId: string,
  conversationId: string,
): Promise<ConversationDetail | null> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: {
      account: true,
      messages: {
        orderBy: { sentAt: "asc" },
        include: { participants: true, attachments: true },
      },
      prioritySignals: true,
      inboxStates: { where: { userId } },
    },
  });
  if (!conversation) return null;

  const [followUpRecords, relatedContacts, relatedConversations] = await Promise.all([
    prisma.followUp.findMany({
      where: { userId, conversationId, status: { in: ["open", "snoozed"] } },
      orderBy: { dueAt: "asc" },
    }),
    prisma.contact.findMany({
      where: {
        userId,
        emailAddress: {
          in: [
            ...new Set(
              conversation.messages.flatMap((message) =>
                message.participants
                  .filter((participant) => participant.role !== "bcc")
                  .map((participant) => participant.emailAddress),
              ),
            ),
          ],
        },
      },
      take: 6,
    }),
    prisma.conversation.findMany({
      where: {
        userId,
        id: { not: conversation.id },
        senderEmail: conversation.senderEmail,
      },
      orderBy: { lastMessageAt: "desc" },
      take: 3,
      select: { id: true, subject: true, lastMessageAt: true, snippet: true },
    }),
  ]);

  const state = conversation.inboxStates[0];

  const messages: MessageView[] = conversation.messages.map((message) => {
    const from = message.participants.find((participant) => participant.role === "from");
    return {
      id: message.id,
      sentAt: message.sentAt.toISOString(),
      from: { name: from?.name ?? "Unknown sender", email: from?.emailAddress ?? "" },
      to: message.participants
        .filter((participant) => participant.role === "to")
        .map((participant) => ({ name: participant.name, email: participant.emailAddress })),
      cc: message.participants
        .filter((participant) => participant.role === "cc")
        .map((participant) => ({ name: participant.name, email: participant.emailAddress })),
      bodyPlain: message.bodyPlain,
      bodyHtmlSanitized: message.bodyHtmlSanitized,
      snippet: message.snippet,
      isFromOwner: message.isFromOwner,
      attachments: message.attachments.map((attachment) => ({
        id: attachment.id,
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        isInline: attachment.isInline,
        contentId: attachment.contentId,
      })),
    };
  });

  return {
    id: conversation.id,
    subject: conversation.subject,
    provider: conversation.provider as ProviderId,
    accountEmailAddress: conversation.account.emailAddress,
    isDevelopment: conversation.account.isDevelopment,
    accountId: conversation.connectedAccountId,
    folder: conversation.folder as "inbox" | "sent",
    isRead: state?.isRead ?? false,
    isStarred: state?.isStarred ?? false,
    isArchived: Boolean(state?.archivedAt),
    snoozedUntil: state?.snoozedUntil?.toISOString() ?? null,
    priorityScore: conversation.prioritySignals.reduce((total, signal) => total + signal.weight, 0),
    priorityReasons: conversation.prioritySignals.map((signal) => ({
      kind: signal.kind as PriorityReasonView["kind"],
      detail: signal.detail,
    })),
    priorityOverride: (state?.priorityOverride as "boost" | "mute" | null) ?? null,
    messages,
    followUps: followUpRecords.map((record) => followUpToView(record)),
    relatedContacts: relatedContacts.map((contact): ContactView => ({
      id: contact.id,
      name: contact.name,
      email: contact.emailAddress,
      organization: contact.organization,
      title: contact.title,
      isStarred: contact.isStarred,
      lastInteractionAt: contact.lastInteractionAt?.toISOString() ?? null,
    })),
    relatedConversations: relatedConversations.map((related) => ({
      id: related.id,
      subject: related.subject,
      snippet: related.snippet,
      lastMessageAt: related.lastMessageAt.toISOString(),
    })),
    sourceVersion: conversation.sourceVersion,
    lastSyncAt: conversation.account.lastSyncAt?.toISOString() ?? null,
  };
}

/* ─── Home & Today snapshot (Part 11 contract) ────────────────────────────── */

/**
 * The live inbox snapshot the Home module consumes: unread, priority,
 * follow-ups, and sync freshness — scoped to the user, of course.
 */
export async function getInboxSnapshotForHome(userId: string): Promise<InboxSnapshot> {
  const [conversations, followUps, accounts] = await Promise.all([
    prisma.conversation.findMany({
      where: { userId },
      select: { id: true, inboxStates: { where: { userId }, select: { isRead: true, archivedAt: true } }, prioritySignals: { select: { weight: true } } },
    }),
    prisma.followUp.findMany({
      where: { userId, status: { in: ["open", "snoozed"] } },
      select: { origin: true },
    }),
    prisma.connectedAccount.findMany({
      where: { userId, status: { not: "disconnected" } },
      select: { lastSyncAt: true },
    }),
  ]);

  let unreadCount = 0;
  let priorityCount = 0;
  for (const conversation of conversations) {
    const state = conversation.inboxStates[0];
    if (state?.archivedAt) continue;
    if (!state?.isRead) unreadCount += 1;
    if (conversation.prioritySignals.reduce((total, signal) => total + signal.weight, 0) >= PRIORITY_THRESHOLD) {
      priorityCount += 1;
    }
  }

  const lastSyncAt = accounts
    .map((account) => account.lastSyncAt)
    .filter((value): value is Date => Boolean(value))
    .sort((a, b) => b.getTime() - a.getTime())[0];

  return {
    unreadCount,
    priorityCount,
    openFollowUps: followUps.filter((item) => item.origin !== "ai-suggested").length,
    suggestedFollowUps: followUps.filter((item) => item.origin === "ai-suggested").length,
    lastSyncAt: lastSyncAt?.toISOString() ?? null,
    accountsConnected: accounts.length,
  };
}

/* ─── Briefing inputs (Part 4.5) ──────────────────────────────────────────── */

export interface BriefingInput {
  unread: { subject: string; senderName: string; isPriority: boolean; reasons: string[] }[];
  needingResponse: { subject: string; senderName: string; reason: string }[];
  dueFollowUps: { title: string; dueAt: string | null; origin: string }[];
  accounts: { emailAddress: string; lastSyncAt: string | null; isStale: boolean }[];
  generatedAt: string;
  totalUnread: number;
}

export async function getBriefingInput(userId: string): Promise<BriefingInput> {
  const now = new Date();
  const conversations = await prisma.conversation.findMany({
    where: { userId },
    include: { inboxStates: { where: { userId } }, prioritySignals: true },
    orderBy: { lastMessageAt: "desc" },
    take: 60,
  });
  const accounts = await prisma.connectedAccount.findMany({ where: { userId } });
  const followUpRecords = await prisma.followUp.findMany({
    where: { userId, status: { in: ["open", "snoozed"] }, dueAt: { not: null } },
    orderBy: { dueAt: "asc" },
    take: 8,
  });

  const unread = conversations
    .filter((conversation) => !(conversation.inboxStates[0]?.isRead ?? false))
    .slice(0, 8)
    .map((conversation) => ({
      subject: conversation.subject,
      senderName: conversation.senderName,
      isPriority: conversation.prioritySignals.reduce((total, signal) => total + signal.weight, 0) >= PRIORITY_THRESHOLD,
      reasons: conversation.prioritySignals.map((signal) => signal.detail),
    }));

  const needingResponse = conversations
    .filter((conversation) =>
      conversation.prioritySignals.some(
        (signal) =>
          signal.kind === "direct-question" ||
          signal.kind === "unanswered-request" ||
          signal.kind === "awaiting-reply",
      ),
    )
    .slice(0, 6)
    .map((conversation) => {
      const signal = conversation.prioritySignals.find(
        (item) => item.kind === "direct-question" || item.kind === "unanswered-request" || item.kind === "awaiting-reply",
      )!;
      return { subject: conversation.subject, senderName: conversation.senderName, reason: signal.detail };
    });

  return {
    unread,
    needingResponse,
    dueFollowUps: followUpRecords.map((record) => ({
      title: record.title,
      dueAt: record.dueAt?.toISOString() ?? null,
      origin: record.origin,
    })),
    accounts: accounts.map((account) => ({
      emailAddress: account.emailAddress,
      lastSyncAt: account.lastSyncAt?.toISOString() ?? null,
      isStale: !account.lastSyncAt || now.getTime() - account.lastSyncAt.getTime() > 30 * 60_000,
    })),
    generatedAt: now.toISOString(),
    totalUnread: unread.length,
  };
}
