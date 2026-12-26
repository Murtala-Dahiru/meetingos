import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import type { InboxSnapshot } from "@/lib/inbox/contracts";
import { hasCriteria, matchExcerpt, parseSearch, type SearchQuery } from "@/lib/inbox/search";
import {
  PRIORITY_THRESHOLD,
  type AccountView,
  type ContactView,
  type ConversationDetail,
  type ConversationListItem,
  type DraftView,
  type FollowUpView,
  type InboxViewId,
  type MailLabel,
  type MessageView,
  type PriorityReasonView,
  type ProviderId,
} from "@/lib/inbox/model";

/**
 * The inbox read layer. Every query starts from `userId`: authorization is
 * part of the WHERE clause, including for counts and search excerpts.
 * Filtering, ordering and paging happen in the database.
 */

export interface InboxListParams {
  view: InboxViewId;
  accountId?: string | null;
  /** One of the mailbox's own labels; shows all mail that has it. */
  label?: string | null;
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
  /** Plain search words, for highlighting. */
  searchTerms: string[];
  drafts: DraftView[];
  followUps: FollowUpView[];
}

export const PAGE_SIZE = 40;
const MAX_PAGES = 25;

/* ─── Accounts and counts ─────────────────────────────────────────────────── */

type AccountRow = {
  id: string;
  provider: string;
  emailAddress: string;
  displayName: string;
  status: string;
  isDevelopment: boolean;
  lastSyncAt: Date | null;
  lastSyncError: string | null;
  labelsJson: string;
};

/** Labels as stored on a mailbox. */
export function parseLabels(json: string): MailLabel[] {
  try {
    const list = JSON.parse(json) as unknown;
    return Array.isArray(list) ? list.filter((item): item is MailLabel => typeof item?.id === "string" && typeof item?.name === "string") : [];
  } catch {
    return [];
  }
}

function mapAccount(account: AccountRow, counts: { unread: number; total: number }): AccountView {
  return {
    id: account.id,
    provider: account.provider as ProviderId,
    emailAddress: account.emailAddress,
    displayName: account.displayName,
    status: account.status as AccountView["status"],
    isDevelopment: account.isDevelopment,
    lastSyncAt: account.lastSyncAt?.toISOString() ?? null,
    lastSyncError: account.lastSyncError,
    isImporting: account.lastSyncAt === null && account.status !== "needs-reconnect" && account.status !== "error",
    unreadCount: counts.unread,
    conversationCount: counts.total,
    labels: parseLabels(account.labelsJson),
  };
}

export async function accountToView(account: AccountRow & { userId: string }): Promise<AccountView> {
  const row = (await countByAccount(account.userId, new Date())).find((item) => item.accountId === account.id);
  return mapAccount(account, { unread: row?.unread ?? 0, total: row?.total ?? 0 });
}

interface CountRow {
  accountId: string;
  total: number;
  all: number;
  priority: number;
  unread: number;
  starred: number;
  sent: number;
  snoozed: number;
  archived: number;
}

/** All view counts in one pass, per account. Must match `viewWhere`. */
function countByAccount(userId: string, now: Date): Promise<CountRow[]> {
  return prisma.$queryRaw<CountRow[]>`
    SELECT x."accountId",
      COUNT(*)::int AS "total",
      COUNT(*) FILTER (WHERE x.active AND x.folder = 'inbox')::int AS "all",
      COUNT(*) FILTER (WHERE x.active AND x.important)::int AS "priority",
      COUNT(*) FILTER (WHERE x.active AND NOT x."isRead")::int AS "unread",
      COUNT(*) FILTER (WHERE x."isStarred")::int AS "starred",
      COUNT(*) FILTER (WHERE x.sent)::int AS "sent",
      COUNT(*) FILTER (WHERE x.snoozed)::int AS "snoozed",
      COUNT(*) FILTER (WHERE x."archivedAt" IS NOT NULL)::int AS "archived"
    FROM (
      SELECT c."connectedAccountId" AS "accountId", c.folder, s."isRead", s."isStarred", s."archivedAt",
        COALESCE(s."snoozedUntil" > ${now}, FALSE) AS snoozed,
        (s."archivedAt" IS NULL AND COALESCE(s."snoozedUntil" > ${now}, FALSE) = FALSE) AS active,
        (COALESCE(s."priorityOverride", '') = 'boost'
          OR (COALESCE(s."priorityOverride", '') <> 'mute' AND c."priorityScore" >= ${PRIORITY_THRESHOLD})) AS important,
        EXISTS (SELECT 1 FROM "Message" m WHERE m."conversationId" = c.id AND m."isFromOwner") AS sent
      FROM "Conversation" c
      JOIN "InboxState" s ON s."conversationId" = c.id AND s."userId" = c."userId"
      WHERE c."userId" = ${userId}
    ) x
    GROUP BY x."accountId"`;
}

/* ─── Conversation list ───────────────────────────────────────────────────── */

/** Conversations of one view. Must match `countByAccount`. */
function viewWhere(userId: string, view: InboxViewId, now: Date): Prisma.ConversationWhereInput {
  const active: Prisma.InboxStateWhereInput = {
    userId,
    archivedAt: null,
    OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
  };
  switch (view) {
    case "priority":
      return {
        AND: [
          { inboxStates: { some: active } },
          {
            OR: [
              { inboxStates: { some: { userId, priorityOverride: "boost" } } },
              {
                priorityScore: { gte: PRIORITY_THRESHOLD },
                inboxStates: { some: { userId, OR: [{ priorityOverride: null }, { priorityOverride: { not: "mute" } }] } },
              },
            ],
          },
        ],
      };
    case "unread":
      return { inboxStates: { some: { ...active, isRead: false } } };
    case "starred":
      return { inboxStates: { some: { userId, isStarred: true } } };
    case "sent":
      return { messages: { some: { isFromOwner: true } } };
    case "snoozed":
      return { inboxStates: { some: { userId, snoozedUntil: { gt: now } } } };
    case "archived":
      return { inboxStates: { some: { userId, archivedAt: { not: null } } } };
    default:
      return { folder: "inbox", inboxStates: { some: active } };
  }
}

/** LIKE wildcards in user input are literal characters. */
const contains = (value: string) => ({
  contains: value.replace(/[\\%_]/g, "\\$&"),
  mode: "insensitive" as const,
});

const person = (value: string): Prisma.MessageParticipantWhereInput => ({
  OR: [{ emailAddress: contains(value) }, { name: contains(value) }],
});

function searchWhere(userId: string, query: SearchQuery): Prisma.ConversationWhereInput[] {
  const dayAfter = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return [
    ...query.terms.map((term): Prisma.ConversationWhereInput => ({
      OR: [
        { subject: contains(term) },
        { messages: { some: { bodyPlain: contains(term) } } },
        { messages: { some: { participants: { some: person(term) } } } },
        { messages: { some: { attachments: { some: { filename: contains(term), isInline: false } } } } },
      ],
    })),
    ...query.from.map((value): Prisma.ConversationWhereInput => ({
      messages: { some: { participants: { some: { role: "from", ...person(value) } } } },
    })),
    ...query.to.map((value): Prisma.ConversationWhereInput => ({
      messages: { some: { participants: { some: { role: { in: ["to", "cc", "bcc"] }, ...person(value) } } } },
    })),
    ...query.subject.map((value): Prisma.ConversationWhereInput => ({ subject: contains(value) })),
    ...(query.hasAttachment ? [{ hasAttachments: true }] : []),
    ...(query.hasFollowUp ? [{ followUps: { some: { userId, status: { in: ["open", "snoozed"] } } } }] : []),
    ...(query.isRead !== null ? [{ inboxStates: { some: { userId, isRead: query.isRead } } }] : []),
    ...(query.isStarred ? [{ inboxStates: { some: { userId, isStarred: true } } }] : []),
    // A conversation is in range when any of its messages is.
    ...(query.after || query.before
      ? [
          {
            messages: {
              some: {
                sentAt: {
                  ...(query.after ? { gte: query.after } : {}),
                  ...(query.before ? { lt: dayAfter(query.before) } : {}),
                },
              },
            },
          },
        ]
      : []),
  ];
}

const listSelect = (userId: string) =>
  ({
    id: true,
    subject: true,
    snippet: true,
    senderName: true,
    senderEmail: true,
    provider: true,
    connectedAccountId: true,
    folder: true,
    hasAttachments: true,
    lastMessageAt: true,
    messageCount: true,
    priorityScore: true,
    sourceVersion: true,
    inboxStates: { where: { userId } },
    prioritySignals: { select: { kind: true, detail: true }, orderBy: { weight: "desc" } },
    followUps: { where: { userId, status: { in: ["open", "snoozed"] } }, select: { origin: true } },
    aiSummaries: { where: { engine: "llm", kind: "short" }, select: { sourceVersion: true } },
  }) satisfies Prisma.ConversationSelect;

type ListRow = Prisma.ConversationGetPayload<{ select: ReturnType<typeof listSelect> }>;

const isImportant = (score: number, override: string | null) =>
  override === "boost" || (override !== "mute" && score >= PRIORITY_THRESHOLD);

function toListItem(row: ListRow, now: Date, match: ConversationListItem["match"]): ConversationListItem {
  const state = row.inboxStates[0];
  const override = (state?.priorityOverride as "boost" | "mute" | null) ?? null;
  const suggested = row.followUps.filter((item) => item.origin === "ai-suggested").length;
  return {
    id: row.id,
    subject: row.subject,
    snippet: row.snippet,
    senderName: row.senderName,
    senderEmail: row.senderEmail,
    provider: row.provider as ProviderId,
    accountId: row.connectedAccountId,
    folder: row.folder as "inbox" | "sent",
    isRead: state?.isRead ?? false,
    isStarred: state?.isStarred ?? false,
    isArchived: Boolean(state?.archivedAt),
    hasAttachments: row.hasAttachments,
    priorityScore: row.priorityScore,
    priorityReasons: row.prioritySignals.map((signal) => ({
      kind: signal.kind as PriorityReasonView["kind"],
      detail: signal.detail,
    })),
    isPriority: isImportant(row.priorityScore, override),
    priorityOverride: override,
    lastMessageAt: row.lastMessageAt.toISOString(),
    messageCount: row.messageCount,
    snoozedUntil: state?.snoozedUntil && state.snoozedUntil > now ? state.snoozedUntil.toISOString() : null,
    openFollowUps: row.followUps.length - suggested,
    suggestedFollowUps: suggested,
    hasSummary: row.aiSummaries.some((summary) => summary.sourceVersion === row.sourceVersion),
    match,
  };
}

/** Explains matches that the visible row doesn't show. */
async function findMatches(rows: ListRow[], terms: string[]): Promise<Map<string, ConversationListItem["match"]>> {
  const result = new Map<string, ConversationListItem["match"]>();
  const hidden = rows.filter(
    (row) => !terms.every((term) => `${row.subject}\n${row.senderName}\n${row.senderEmail}`.toLowerCase().includes(term.toLowerCase())),
  );
  if (terms.length === 0 || hidden.length === 0) return result;
  const messages = await prisma.message.findMany({
    where: {
      conversationId: { in: hidden.map((row) => row.id) },
      OR: terms.flatMap((term): Prisma.MessageWhereInput[] => [
        { bodyPlain: contains(term) },
        { attachments: { some: { filename: contains(term), isInline: false } } },
        { participants: { some: person(term) } },
      ]),
    },
    orderBy: { sentAt: "desc" },
    distinct: ["conversationId"],
    select: {
      conversationId: true,
      bodyPlain: true,
      attachments: { where: { isInline: false }, select: { filename: true } },
      participants: { select: { name: true, emailAddress: true } },
    },
  });
  for (const message of messages) {
    const body = matchExcerpt(message.bodyPlain, terms);
    const file = message.attachments.find((item) => matchExcerpt(item.filename, terms));
    const who = message.participants.find((item) => matchExcerpt(`${item.name} ${item.emailAddress}`, terms));
    result.set(
      message.conversationId,
      body
        ? { source: "message", text: body }
        : file
          ? { source: "attachment", text: file.filename }
          : who
            ? { source: "person", text: `${who.name} <${who.emailAddress}>` }
            : null,
    );
  }
  return result;
}

const DRAFT_STATES: Record<"drafts" | "scheduled", string[]> = {
  drafts: ["draft", "failed", "unconfirmed", "sending"],
  scheduled: ["scheduled"],
};

export async function getInboxData(userId: string, params: InboxListParams): Promise<InboxData> {
  const now = new Date();
  const page = Math.min(MAX_PAGES, Math.max(1, params.page ?? 1));
  const query = parseSearch(params.q ?? "");
  const searching = hasCriteria(query);
  const showsList = !["drafts", "scheduled", "follow-ups"].includes(params.view);

  const where: Prisma.ConversationWhereInput = {
    userId,
    AND: [
      // Searching from the inbox covers all mail, archived and snoozed included.
      ...((searching || params.label) && params.view === "all" ? [] : [viewWhere(userId, params.view, now)]),
      ...searchWhere(userId, {
        ...query,
        hasAttachment: query.hasAttachment || Boolean(params.hasAttachment),
        isRead: params.unreadOnly ? false : query.isRead,
        isStarred: query.isStarred || Boolean(params.starredOnly),
        after: params.from ?? query.after,
        before: params.to ?? query.before,
      }),
      ...(params.accountId ? [{ connectedAccountId: params.accountId }] : []),
      ...(params.label ? [{ labels: { has: params.label } }] : []),
      ...(params.contactEmail
        ? [{ messages: { some: { participants: { some: { emailAddress: params.contactEmail.toLowerCase() } } } } }]
        : []),
    ],
  };

  const [accounts, countRows, rows, total, drafts, followUps] = await Promise.all([
    prisma.connectedAccount.findMany({
      where: { userId, status: { not: "disconnected" } },
      orderBy: { createdAt: "asc" },
    }),
    countByAccount(userId, now),
    showsList
      ? prisma.conversation.findMany({
          where,
          select: listSelect(userId),
          orderBy: [{ lastMessageAt: "desc" }, { id: "asc" }],
          // Pages accumulate: "Load more" extends the list instead of replacing it.
          take: page * PAGE_SIZE,
        })
      : [],
    showsList ? prisma.conversation.count({ where }) : 0,
    prisma.draft.findMany({
      where: { userId, state: { in: [...DRAFT_STATES.drafts, ...DRAFT_STATES.scheduled] } },
      orderBy: { updatedAt: "desc" },
      take: 200,
      include: draftFiles,
    }),
    prisma.followUp.findMany({
      where: {
        userId,
        OR: [
          { status: { in: ["open", "snoozed"] } },
          { status: "done", completedAt: { gte: new Date(now.getTime() - 14 * 86_400_000) } },
        ],
      },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: 300,
      include: { conversation: { select: { subject: true } } },
    }),
  ]);

  const matches = searching ? await findMatches(rows, query.terms) : new Map<string, ConversationListItem["match"]>();
  // Counts follow the selected account, like the list does.
  const counted = params.accountId ? countRows.filter((row) => row.accountId === params.accountId) : countRows;
  const sum = (key: Exclude<keyof CountRow, "accountId">) => counted.reduce((value, row) => value + row[key], 0);
  const inDrafts = (view: "drafts" | "scheduled") =>
    drafts.filter(
      (draft) =>
        DRAFT_STATES[view].includes(draft.state) &&
        (!params.accountId || draft.connectedAccountId === params.accountId),
    );
  const words = query.terms.map((term) => term.toLowerCase());
  const matchesWords = (text: string) => words.every((word) => text.toLowerCase().includes(word));

  return {
    accounts: accounts.map((account) => {
      const row = countRows.find((item) => item.accountId === account.id);
      return mapAccount(account, { unread: row?.unread ?? 0, total: row?.total ?? 0 });
    }),
    counts: {
      all: sum("all"),
      priority: sum("priority"),
      unread: sum("unread"),
      starred: sum("starred"),
      sent: sum("sent"),
      snoozed: sum("snoozed"),
      archived: sum("archived"),
      drafts: inDrafts("drafts").length,
      scheduled: inDrafts("scheduled").length,
      "follow-ups": followUps.filter((item) => item.status !== "done").length,
    },
    list: rows.map((row) => toListItem(row, now, matches.get(row.id) ?? null)),
    totalForView: total,
    page,
    hasMore: rows.length < total && page < MAX_PAGES,
    searchTerms: query.terms,
    drafts: inDrafts(params.view === "scheduled" ? "scheduled" : "drafts")
      .filter((draft) => matchesWords(`${draft.subject} ${draft.bodyPlain} ${draft.toAddresses}`))
      .map((draft) => draftToView(draft)),
    followUps: followUps
      .filter((item) => matchesWords(`${item.title} ${item.detail ?? ""} ${item.conversation?.subject ?? ""}`))
      .map((record) => followUpToView(record)),
  };
}

const draftFiles = { files: { where: { ready: true }, orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, sizeBytes: true } } } satisfies Prisma.DraftInclude;

/** One draft for a deep link (`/inbox?draft=…`). */
export async function getDraft(userId: string, draftId: string): Promise<DraftView | null> {
  const draft = await prisma.draft.findFirst({ where: { id: draftId, userId, state: { not: "sent" } }, include: draftFiles });
  return draft ? draftToView(draft) : null;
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
  replyToMessageId: string | null;
  connectedAccountId: string;
  errorMessage: string | null;
  updatedAt: Date;
  scheduledAt: Date | null;
  files?: { id: string; fileName: string; sizeBytes: number }[];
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
    replyToMessageId: draft.replyToMessageId,
    accountId: draft.connectedAccountId,
    errorMessage: draft.errorMessage,
    updatedAt: draft.updatedAt.toISOString(),
    scheduledAt: draft.scheduledAt?.toISOString() ?? null,
    files: draft.files ?? [],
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
  completionNotes: string | null;
  completedAt: Date | null;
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
    completionNotes: record.completionNotes,
    completedAt: record.completedAt?.toISOString() ?? null,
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
      aiSummaries: { where: { engine: "llm" }, select: { kind: true, sourceVersion: true } },
    },
  });
  if (!conversation) return null;

  const others = [
    ...new Set(
      conversation.messages.flatMap((message) => message.participants.map((participant) => participant.emailAddress)),
    ),
  ].filter((email) => email && email !== conversation.account.emailAddress.toLowerCase());

  const [followUpRecords, relatedContacts, relatedConversations, linkedMeetings] = await Promise.all([
    prisma.followUp.findMany({
      where: { userId, conversationId, status: { in: ["open", "snoozed"] } },
      orderBy: { dueAt: "asc" },
    }),
    prisma.contact.findMany({
      where: { userId, emailAddress: { in: others } },
      orderBy: [{ isStarred: "desc" }, { lastInteractionAt: { sort: "desc", nulls: "last" } }],
      take: 6,
    }),
    // Same person by exact address, whichever side started the thread.
    prisma.conversation.findMany({
      where: { userId, id: { not: conversation.id }, senderEmail: conversation.senderEmail },
      orderBy: { lastMessageAt: "desc" },
      take: 4,
      select: { id: true, subject: true, lastMessageAt: true, snippet: true },
    }),
    prisma.calendarEvent.findMany({
      where: { ownerUserId: userId, conversationId, deletedAt: null, status: { not: "cancelled" } },
      orderBy: { startUtc: "asc" },
      take: 5,
      select: { id: true, title: true, startUtc: true, status: true },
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
    priorityScore: conversation.priorityScore,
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
    linkedMeetings: linkedMeetings.map((meeting) => ({
      id: meeting.id,
      title: meeting.title,
      startUtc: meeting.startUtc.toISOString(),
      status: meeting.status,
    })),
    readySummaries: conversation.aiSummaries
      .filter((summary) => summary.sourceVersion === conversation.sourceVersion)
      .map((summary) => summary.kind as ConversationDetail["readySummaries"][number]),
    labels: conversation.labels,
    accountStatus: conversation.account.status as AccountView["status"],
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
  const [counts, followUps, accounts] = await Promise.all([
    countByAccount(userId, new Date()),
    prisma.followUp.groupBy({
      by: ["origin"],
      where: { userId, status: { in: ["open", "snoozed"] } },
      _count: true,
    }),
    prisma.connectedAccount.findMany({
      where: { userId, status: { not: "disconnected" } },
      select: { lastSyncAt: true },
    }),
  ]);
  const total = followUps.reduce((sum, row) => sum + row._count, 0);
  const suggested = followUps.find((row) => row.origin === "ai-suggested")?._count ?? 0;
  const lastSync = Math.max(0, ...accounts.map((account) => account.lastSyncAt?.getTime() ?? 0));
  return {
    unreadCount: counts.reduce((sum, row) => sum + row.unread, 0),
    priorityCount: counts.reduce((sum, row) => sum + row.priority, 0),
    openFollowUps: total - suggested,
    suggestedFollowUps: suggested,
    lastSyncAt: lastSync ? new Date(lastSync).toISOString() : null,
    accountsConnected: accounts.length,
  };
}

/* ─── Briefing inputs ─────────────────────────────────────────────────────── */

export interface BriefingItem {
  conversationId: string;
  subject: string;
  senderName: string;
  reason: string | null;
}

export interface BriefingInput {
  unread: number;
  priority: BriefingItem[];
  needingResponse: BriefingItem[];
  dueFollowUps: { id: string; title: string; dueAt: string; isOverdue: boolean; conversationId: string | null }[];
  accounts: { emailAddress: string; lastSyncAt: string | null; isStale: boolean }[];
}

const RESPONSE_SIGNALS = ["direct-question", "unanswered-request", "awaiting-reply"];

/** What needs attention now. Muted, archived and snoozed threads stay out. */
export async function getBriefingInput(userId: string): Promise<BriefingInput> {
  const now = new Date();
  const [counts, important, accounts, followUps] = await Promise.all([
    countByAccount(userId, now),
    prisma.conversation.findMany({
      where: { userId, ...viewWhere(userId, "priority", now) },
      select: listSelect(userId),
      orderBy: [{ priorityScore: "desc" }, { lastMessageAt: "desc" }],
      take: 12,
    }),
    prisma.connectedAccount.findMany({
      where: { userId, status: { not: "disconnected" } },
      select: { emailAddress: true, lastSyncAt: true, status: true },
    }),
    // Suggestions are not commitments, so only confirmed and own items count.
    prisma.followUp.findMany({
      where: {
        userId,
        origin: { not: "ai-suggested" },
        status: { in: ["open", "snoozed"] },
        dueAt: { lte: new Date(now.getTime() + 36 * 3_600_000) },
      },
      orderBy: { dueAt: "asc" },
      take: 6,
    }),
  ]);
  const item = (row: ListRow, kinds?: string[]): BriefingItem => ({
    conversationId: row.id,
    subject: row.subject,
    senderName: row.senderName,
    reason: (kinds ? row.prioritySignals.find((signal) => kinds.includes(signal.kind)) : row.prioritySignals[0])?.detail ?? null,
  });
  const waiting = important.filter((row) => row.prioritySignals.some((signal) => RESPONSE_SIGNALS.includes(signal.kind)));
  return {
    unread: counts.reduce((sum, row) => sum + row.unread, 0),
    needingResponse: waiting.slice(0, 5).map((row) => item(row, RESPONSE_SIGNALS)),
    priority: important.filter((row) => !waiting.includes(row)).slice(0, 4).map((row) => item(row)),
    dueFollowUps: followUps.map((record) => ({
      id: record.id,
      title: record.title,
      dueAt: record.dueAt!.toISOString(),
      isOverdue: record.dueAt! < now,
      conversationId: record.conversationId,
    })),
    accounts: accounts.map((account) => ({
      emailAddress: account.emailAddress,
      lastSyncAt: account.lastSyncAt?.toISOString() ?? null,
      isStale:
        ["error", "needs-reconnect"].includes(account.status) ||
        !account.lastSyncAt ||
        now.getTime() - account.lastSyncAt.getTime() > 30 * 60_000,
    })),
  };
}
