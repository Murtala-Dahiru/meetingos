import { Prisma } from "@prisma/client";
import {
  CHANNEL_CATEGORIES,
  channelName,
  directKeyOf,
  MAX_GROUP_MEMBERS,
  type CallMedia,
  type CallStatus,
  type ChannelCategory,
  type ConversationDetail,
  type ConversationKind,
  type ConversationSummary,
  type MemberView,
  type NotifyLevel,
  type PersonView,
  type Visibility,
} from "@/lib/communicate/model";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { getMembership } from "@/lib/server/tenant";
import { done, fail, isGuardRefusal, isOrgAdmin, isUniqueViolation, loadAccess, loadPolicy, NO_CONVERSATION, readableSql, seatsOf, TX, type Access, type Result, type Viewer } from "./access";
import { closeCallsFor } from "./calls";
import { later, publish } from "./events";
import { appendSystem, hrefOf } from "./messages";
import { dropNoticesOf, notify, settleNotices } from "./notify";
import { parseMeta, previewOf } from "./view";

/** Conversations: listing, opening, creating, and who is in them. */

interface SummaryRow {
  id: string;
  kind: ConversationKind;
  visibility: Visibility;
  category: ChannelCategory;
  name: string;
  topic: string;
  imageFileId: string | null;
  organizationId: string;
  organizationName: string;
  spaceId: string | null;
  spaceName: string | null;
  archivedAt: Date | null;
  lastMessageAt: Date;
  lastSeq: number;
  revision: number;
  insider: boolean;
  joined: boolean;
  lastReadSeq: number | null;
  markedUnread: boolean | null;
  notify: NotifyLevel | null;
  mutedUntil: Date | null;
  pinnedAt: Date | null;
  hiddenAt: Date | null;
  external: boolean;
  memberCount: number;
  people: { id: string; name: string; email: string; guest: boolean; company: string | null }[] | null;
  last: { seq: number; senderId: string | null; senderName: string; kind: string; body: string; metaJson: string; createdAt: string; fileName: string | null; durationMs: number | null; names: { id: string; name: string }[] | null } | null;
  unread: number;
  mentions: number;
  call: { id: string; media: CallMedia; status: CallStatus } | null;
}

/** Counting stops here: "99+" says enough. */
const COUNT_LIMIT = 100;

export async function summaries(viewerId: string, where: Prisma.Sql): Promise<ConversationSummary[]> {
  const rows = await prisma.$queryRaw<SummaryRow[]>`
    SELECT c."id", c."kind", c."visibility", c."category", c."name", c."topic", c."imageFileId", c."organizationId", o."name" AS "organizationName", c."spaceId", sp."name" AS "spaceName",
      c."archivedAt", c."lastMessageAt", c."lastSeq", c."revision", (om."id" IS NOT NULL) AS "insider", (s."id" IS NOT NULL) AS "joined",
      s."lastReadSeq", s."markedUnread", s."notify", s."mutedUntil", s."pinnedAt", s."archivedAt" AS "hiddenAt",
      EXISTS (SELECT 1 FROM "ChatMember" x WHERE x."conversationId" = c."id" AND x."kind" = 'guest') AS "external",
      (SELECT count(*)::int FROM "ChatMember" x WHERE x."conversationId" = c."id") AS "memberCount",
      (SELECT jsonb_agg(p) FROM (
        SELECT u."id", u."name", u."email", (x."kind" = 'guest') AS "guest", g."company"
        FROM "ChatMember" x JOIN "User" u ON u."id" = x."userId" LEFT JOIN "ChatGuest" g ON g."organizationId" = c."organizationId" AND g."userId" = x."userId"
        WHERE x."conversationId" = c."id" AND x."userId" <> ${viewerId} AND c."kind" <> 'channel' ORDER BY x."joinedAt", x."id" LIMIT 4) p) AS "people",
      (SELECT to_jsonb(l) FROM (
        SELECT m."seq", m."senderId", COALESCE(u."name", m."senderName") AS "senderName", m."kind", left(m."body", 600) AS "body", m."metaJson", m."createdAt",
          (SELECT f."fileName" FROM "ChatFile" f WHERE f."messageId" = m."id" ORDER BY f."createdAt" LIMIT 1) AS "fileName",
          (SELECT f."durationMs" FROM "ChatFile" f WHERE f."messageId" = m."id" ORDER BY f."createdAt" LIMIT 1) AS "durationMs",
          (SELECT jsonb_agg(jsonb_build_object('id', mu."id", 'name', mu."name")) FROM "ChatMention" mm JOIN "User" mu ON mu."id" = mm."userId" WHERE mm."messageId" = m."id") AS "names"
        FROM "ChatMessage" m LEFT JOIN "User" u ON u."id" = m."senderId"
        WHERE m."conversationId" = c."id" AND m."deletedAt" IS NULL AND (m."threadRootId" IS NULL OR m."alsoInMain") AND m."anchorSeq" > COALESCE(s."historyFromSeq", 0)
        ORDER BY m."seq" DESC LIMIT 1) l) AS "last",
      CASE WHEN s."id" IS NULL THEN 0 ELSE (SELECT count(*)::int FROM (
        SELECT 1 FROM "ChatMessage" m WHERE m."conversationId" = c."id" AND m."seq" > s."lastReadSeq" AND m."anchorSeq" > s."historyFromSeq" AND m."senderId" IS DISTINCT FROM ${viewerId}
          AND m."deletedAt" IS NULL AND m."kind" <> 'system' AND (m."threadRootId" IS NULL OR m."alsoInMain") LIMIT ${COUNT_LIMIT}) n) END AS "unread",
      CASE WHEN s."id" IS NULL THEN 0 ELSE (SELECT count(*)::int FROM (
        SELECT 1 FROM "ChatMention" x JOIN "ChatMessage" m ON m."id" = x."messageId" WHERE x."userId" = ${viewerId} AND x."conversationId" = c."id" AND m."seq" > s."lastReadSeq"
          AND (m."threadRootId" IS NULL OR m."alsoInMain") LIMIT ${COUNT_LIMIT}) n) END AS "mentions",
      (SELECT jsonb_build_object('id', k."id", 'media', k."media", 'status', k."status") FROM "ChatCall" k WHERE k."activeKey" = c."id") AS "call"
    FROM "ChatConversation" c
    JOIN "Organization" o ON o."id" = c."organizationId"
    LEFT JOIN "ChatSpace" sp ON sp."id" = c."spaceId"
    LEFT JOIN "ChatMember" s ON s."conversationId" = c."id" AND s."userId" = ${viewerId}
    LEFT JOIN "Membership" om ON om."organizationId" = c."organizationId" AND om."userId" = ${viewerId}
    WHERE ${readableSql(viewerId)} AND ${where}
    ORDER BY c."lastMessageAt" DESC, c."id"
    LIMIT 500`;
  return rows.map((row) => summaryView(row, viewerId));
}

function summaryView(row: SummaryRow, viewerId: string): ConversationSummary {
  const people: PersonView[] = (row.people ?? []).map((person) => ({
    id: person.id,
    name: person.name,
    // Guests see names, not addresses.
    ...(row.insider ? { email: person.email } : {}),
    guest: person.guest,
    ...(person.company ? { company: person.company } : {}),
  }));
  const title =
    row.kind === "direct" ? (people[0]?.name ?? "Notes to yourself")
    : row.kind === "channel" ? row.name
    : row.name || people.map((person) => person.name.split(" ")[0]).join(", ") || "Group";
  const last = row.last;
  return {
    id: row.id,
    kind: row.kind,
    visibility: row.visibility,
    category: row.category,
    title,
    topic: row.topic,
    imageUrl: row.imageFileId ? `/api/communicate/files/${row.imageFileId}` : null,
    organizationId: row.organizationId,
    organizationName: row.organizationName,
    space: row.spaceId && row.spaceName ? { id: row.spaceId, name: row.spaceName } : null,
    asGuest: !row.insider,
    external: row.external,
    archived: row.archivedAt !== null,
    people,
    memberCount: row.memberCount,
    last: last
      ? {
          seq: last.seq,
          senderId: last.senderId,
          senderName: last.senderId === viewerId ? "You" : last.senderName,
          preview: previewOf({ kind: last.kind, body: last.body, meta: parseMeta(last.metaJson), senderName: last.senderId === viewerId ? "You" : last.senderName, names: last.names ?? [], fileName: last.fileName, durationMs: last.durationMs }),
          at: /[zZ]$/.test(last.createdAt) ? last.createdAt : `${last.createdAt}Z`,
        }
      : null,
    lastMessageAt: row.lastMessageAt.toISOString(),
    lastSeq: row.lastSeq,
    revision: row.revision,
    unread: row.unread,
    mentions: row.mentions,
    markedUnread: row.markedUnread ?? false,
    lastReadSeq: row.lastReadSeq ?? 0,
    notify: row.notify ?? "all",
    mutedUntil: row.mutedUntil && row.mutedUntil > new Date() ? row.mutedUntil.toISOString() : null,
    pinned: row.pinnedAt !== null,
    hidden: row.hiddenAt !== null,
    joined: row.joined,
    call: row.call,
  };
}

/** Conversations of the active organization, and those the person is a guest in; `only` one of them when just that one changed. */
export async function listConversations(viewer: Viewer, organizationId: string, only?: string): Promise<Result<ConversationSummary[]>> {
  const rows = await summaries(viewer.id, Prisma.sql`s."id" IS NOT NULL AND (c."organizationId" = ${organizationId} OR om."id" IS NULL) AND ${only ? Prisma.sql`c."id" = ${only}` : Prisma.sql`TRUE`}`);
  later(() => markDelivered(viewer.id, only));
  return done(rows);
}

/** Having the list open means the messages arrived on this device. */
async function markDelivered(viewerId: string, only?: string): Promise<void> {
  const rows = await prisma.$queryRaw<{ conversationId: string; deliveredSeq: number }[]>`
    UPDATE "ChatMember" s SET "deliveredSeq" = c."lastSeq" FROM "ChatConversation" c
    WHERE c."id" = s."conversationId" AND s."userId" = ${viewerId} AND s."deliveredSeq" < c."lastSeq" AND ${only ? Prisma.sql`c."id" = ${only}` : Prisma.sql`TRUE`} RETURNING s."conversationId", s."deliveredSeq"`;
  if (rows.length === 0) return;
  const others = await prisma.chatMember.findMany({ where: { conversationId: { in: rows.map((row) => row.conversationId) }, conversation: { kind: "direct" }, userId: { not: viewerId } }, select: { conversationId: true, userId: true } });
  for (const other of others) publish([other.userId], { k: "delivered", c: other.conversationId, u: viewerId, s: rows.find((row) => row.conversationId === other.conversationId)!.deliveredSeq });
}

export interface ChannelEntry {
  id: string;
  name: string;
  topic: string;
  description: string;
  visibility: Visibility;
  category: ChannelCategory;
  memberCount: number;
  joined: boolean;
  archived: boolean;
  lastMessageAt: string;
}

/** Public channels, restricted ones by name, and private ones the person is in. */
export async function browseChannels(viewer: Viewer, organizationId: string, query: string): Promise<Result<ChannelEntry[]>> {
  if (!(await getMembership(viewer.id, organizationId))) return fail("not-found", "Organization not found.");
  const rows = await prisma.chatConversation.findMany({
    where: {
      organizationId,
      kind: "channel",
      OR: [{ visibility: { in: ["public", "restricted"] } }, { members: { some: { userId: viewer.id } } }],
      ...(query ? { AND: { OR: [{ name: { contains: query, mode: "insensitive" as const } }, { topic: { contains: query, mode: "insensitive" as const } }, { description: { contains: query, mode: "insensitive" as const } }] } } : {}),
    },
    include: { _count: { select: { members: true } }, members: { where: { userId: viewer.id }, select: { id: true } } },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
    take: 300,
  });
  return done(
    rows.map((row) => ({
      id: row.id,
      name: row.name,
      // About a channel one can't enter, only its name and description.
      topic: row.visibility === "restricted" && row.members.length === 0 ? "" : row.topic,
      description: row.description,
      visibility: row.visibility as Visibility,
      category: row.category as ChannelCategory,
      memberCount: row._count.members,
      joined: row.members.length > 0,
      archived: row.archivedAt !== null,
      lastMessageAt: row.lastMessageAt.toISOString(),
    })),
  );
}

export async function getConversation(viewer: Viewer, conversationId: string): Promise<Result<ConversationDetail>> {
  const [access, [summary], seats, row, mine] = await Promise.all([
    loadAccess(viewer.id, conversationId),
    summaries(viewer.id, Prisma.sql`c."id" = ${conversationId}`),
    seatsOf(conversationId),
    prisma.chatConversation.findUnique({ where: { id: conversationId }, select: { description: true, postingPolicy: true, invitePolicy: true, isDefault: true, createdAt: true, createdById: true } }),
    prisma.chatProfile.findUnique({ where: { userId: viewer.id }, select: { readReceipts: true } }),
  ]);
  if (!access || !summary || !row) return NO_CONVERSATION;
  const quiet = new Set(
    (await prisma.chatProfile.findMany({ where: { userId: { in: seats.map((seat) => seat.userId) }, readReceipts: false }, select: { userId: true } })).map((profile) => profile.userId),
  );
  const creator = row.createdById ? (seats.find((seat) => seat.userId === row.createdById)?.name ?? (await prisma.user.findUnique({ where: { id: row.createdById }, select: { name: true } }))?.name ?? null) : null;
  // Hiding one's own read marks hides those of the others too.
  const showReads = mine?.readReceipts !== false;
  const members: MemberView[] = seats.map((seat) => ({
    id: seat.userId,
    name: seat.name,
    ...(access.orgRole ? { email: seat.email } : {}),
    guest: seat.kind === "guest",
    ...(seat.company ? { company: seat.company } : {}),
    role: seat.role === "admin" ? "admin" : "member",
    lastReadSeq: seat.userId === viewer.id || (showReads && !quiet.has(seat.userId)) ? seat.lastReadSeq : 0,
    deliveredSeq: seat.deliveredSeq,
    joinedAt: seat.joinedAt.toISOString(),
  }));
  return done({
    ...summary,
    description: row.description,
    postingPolicy: row.postingPolicy === "admins" ? "admins" : "everyone",
    invitePolicy: row.invitePolicy === "admins" ? "admins" : "everyone",
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
    createdByName: creator,
    members,
    can: access.can,
  });
}

/* ─── Creating ────────────────────────────────────────────────────────────── */

/** Of these people, those who can be put into a conversation of this organization. */
async function eligible(organizationId: string, userIds: string[]): Promise<Map<string, "member" | "guest">> {
  const [members, guests] = await Promise.all([
    prisma.membership.findMany({ where: { organizationId, userId: { in: userIds } }, select: { userId: true } }),
    prisma.chatGuest.findMany({ where: { organizationId, userId: { in: userIds }, revokedAt: null }, select: { userId: true } }),
  ]);
  return new Map<string, "member" | "guest">([...guests.map((row) => [row.userId, "guest"] as const), ...members.map((row) => [row.userId, "member"] as const)]);
}

export async function openDirect(viewer: Viewer, organizationId: string, userId: string): Promise<Result<{ id: string }>> {
  const directKey = directKeyOf(viewer.id, userId);
  // Already talking somewhere the person can open: go there.
  const existing = await prisma.chatConversation.findMany({ where: { directKey }, select: { id: true, organizationId: true } });
  for (const row of existing.sort((a, b) => Number(b.organizationId === organizationId) - Number(a.organizationId === organizationId))) {
    if ((await loadAccess(viewer.id, row.id))?.seat) return done({ id: row.id });
  }
  if (!(await getMembership(viewer.id, organizationId))) return fail("not-found", "Organization not found.");
  const kinds = await eligible(organizationId, [userId]);
  const kind = kinds.get(userId);
  if (!kind) return fail("not-found", "This person isn't in your organization. Invite them first.");
  const ids = [...new Set([viewer.id, userId])];
  try {
    const row = await prisma.$transaction(async (tx) => {
      const conversation = await tx.chatConversation.upsert({
        where: { organizationId_directKey: { organizationId, directKey } },
        create: { organizationId, kind: "direct", directKey, createdById: viewer.id },
        update: {},
        select: { id: true },
      });
      // Someone who left and came back finds the conversation again.
      await tx.chatMember.createMany({ data: ids.map((id) => ({ conversationId: conversation.id, userId: id, kind: id === userId && id !== viewer.id ? kind : "member" })), skipDuplicates: true });
      return conversation;
    }, TX);
    publish(ids, { k: "list" });
    return done(row);
  } catch (error) {
    if (isUniqueViolation(error)) return openDirect(viewer, organizationId, userId);
    if (isGuardRefusal(error)) return fail("not-found", "This person isn't in your organization anymore.");
    throw error;
  }
}

export interface GroupInput {
  name: string;
  description: string;
  userIds: string[];
}

export async function createGroup(viewer: Viewer, organizationId: string, input: GroupInput): Promise<Result<{ id: string }>> {
  if (!(await getMembership(viewer.id, organizationId))) return fail("not-found", "Organization not found.");
  const others = [...new Set(input.userIds)].filter((id) => id !== viewer.id);
  if (others.length + 1 > MAX_GROUP_MEMBERS) return fail("invalid", `A group can have up to ${MAX_GROUP_MEMBERS} people. Use a channel for more.`);
  const kinds = await eligible(organizationId, others);
  if (kinds.size !== others.length) return fail("invalid", "Somebody you chose isn't in this organization anymore.");
  const row = await prisma.$transaction(async (tx) => {
    const conversation = await tx.chatConversation.create({ data: { organizationId, kind: "group", name: input.name.trim(), description: input.description.trim(), createdById: viewer.id }, select: { id: true } });
    await tx.chatMember.createMany({
      data: [{ conversationId: conversation.id, userId: viewer.id, role: "admin", addedById: viewer.id }, ...others.map((userId) => ({ conversationId: conversation.id, userId, kind: kinds.get(userId)!, addedById: viewer.id }))],
    });
    return conversation;
  }, TX);
  await appendSystem(row.id, viewer, { event: "created" });
  publish([viewer.id, ...others], { k: "list" });
  later(() => invited(viewer, row.id, input.name.trim() || "a group", others));
  await writeAudit({ userId: viewer.id, organizationId, action: "chat.group.create", targetType: "conversation", targetId: row.id, metadata: { people: others.length + 1 } });
  return done(row);
}

export interface ChannelInput {
  name: string;
  description: string;
  visibility: Visibility;
  category: ChannelCategory;
  userIds: string[];
  spaceId?: string | null;
  isDefault?: boolean;
}

export async function createChannel(viewer: Viewer, organizationId: string, input: ChannelInput): Promise<Result<{ id: string }>> {
  const [membership, policy] = await Promise.all([getMembership(viewer.id, organizationId), loadPolicy(organizationId)]);
  if (!membership) return fail("not-found", "Organization not found.");
  const admin = isOrgAdmin(membership.role);
  if (!admin && (input.visibility === "private" ? policy.createPrivateChannels : policy.createPublicChannels) === "admins") {
    return fail("forbidden", `Only admins of ${membership.name} create ${input.visibility === "private" ? "private " : ""}channels.`);
  }
  if (input.isDefault && (!admin || input.visibility !== "public")) return fail("forbidden", "Only admins can make a public channel everybody joins.");
  const name = channelName(input.name);
  if (name.length < 2) return fail("invalid", "Give the channel a name of at least 2 letters.");
  if (input.spaceId && !(await prisma.chatSpace.findFirst({ where: { id: input.spaceId, organizationId, archivedAt: null }, select: { id: true } }))) return fail("not-found", "This space doesn't exist anymore.");
  const others = [...new Set(input.userIds)].filter((id) => id !== viewer.id);
  const kinds = await eligible(organizationId, others);
  if (kinds.size !== others.length) return fail("invalid", "Somebody you chose isn't in this organization anymore.");
  const announcement = input.category === "announcement";
  try {
    const row = await prisma.$transaction(async (tx) => {
      const conversation = await tx.chatConversation.create({
        data: { organizationId, kind: "channel", visibility: input.visibility, category: CHANNEL_CATEGORIES.includes(input.category) ? input.category : "custom", name, nameKey: name, description: input.description.trim(), spaceId: input.spaceId ?? null, isDefault: input.isDefault ?? false, postingPolicy: announcement ? "admins" : "everyone", createdById: viewer.id },
        select: { id: true },
      });
      const level = announcement ? "all" : "mentions";
      await tx.chatMember.createMany({
        data: [{ conversationId: conversation.id, userId: viewer.id, role: "admin", notify: "all", addedById: viewer.id }, ...others.map((userId) => ({ conversationId: conversation.id, userId, kind: kinds.get(userId)!, notify: level, addedById: viewer.id }))],
      });
      if (input.isDefault) await seatEverybody(tx, conversation.id);
      return conversation;
    }, TX);
    await appendSystem(row.id, viewer, { event: "created", value: name });
    publish((await seatsOf(row.id)).map((seat) => seat.userId), { k: "list" });
    later(() => invited(viewer, row.id, `#${name}`, others));
    await writeAudit({ userId: viewer.id, organizationId, action: "chat.channel.create", targetType: "conversation", targetId: row.id, metadata: { visibility: input.visibility } });
    return done(row);
  } catch (error) {
    if (isUniqueViolation(error)) return nameTaken(viewer, organizationId, name);
    throw error;
  }
}

/** A private channel with that name must not give itself away. */
async function nameTaken(viewer: Viewer, organizationId: string, name: string) {
  const other = await prisma.chatConversation.findFirst({ where: { organizationId, nameKey: name }, select: { visibility: true, members: { where: { userId: viewer.id }, select: { id: true } } } });
  return fail("conflict", other && (other.visibility !== "private" || other.members.length > 0) ? `There is already a channel #${name}.` : `The name ${name} can't be used. Choose another one.`);
}

async function seatEverybody(db: Prisma.TransactionClient, conversationId: string): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "ChatMember" ("id", "conversationId", "userId", "notify", "lastReadSeq", "deliveredSeq")
    SELECT gen_random_uuid()::text, c."id", m."userId", CASE WHEN c."category" = 'announcement' THEN 'all' ELSE 'mentions' END, c."lastSeq", c."lastSeq"
    FROM "ChatConversation" c JOIN "Membership" m ON m."organizationId" = c."organizationId" WHERE c."id" = ${conversationId}
    ON CONFLICT ("conversationId", "userId") DO NOTHING`;
}

/** A shared organization starts with one channel for everybody. */
export async function ensureGeneralChannel(organizationId: string): Promise<void> {
  const made = await prisma.$transaction(async (tx) => {
    // Only ever once: an organization may archive or rename it.
    if ((await tx.chatConversation.count({ where: { organizationId, kind: "channel" } })) > 0) return false;
    const { count } = await tx.chatConversation.createMany({
      data: [{ organizationId, kind: "channel", visibility: "public", category: "general", name: "general", nameKey: "general", description: "For everybody in the organization.", isDefault: true }],
      skipDuplicates: true,
    });
    const row = await tx.chatConversation.findUnique({ where: { organizationId_nameKey: { organizationId, nameKey: "general" } }, select: { id: true } });
    if (row && count) await seatEverybody(tx, row.id);
    return count > 0;
  }, TX);
  if (made) await writeAudit({ organizationId, action: "chat.channel.default", outcome: "success" });
}

async function invited(viewer: Viewer, conversationId: string, name: string, userIds: string[]): Promise<void> {
  await notify(userIds.map((userId) => ({ userId, kind: "invitation" as const, title: `${viewer.name} added you to ${name}`, body: "", href: hrefOf(conversationId), dedupeKey: `added:${conversationId}`, sourceId: conversationId })));
}

/* ─── Changing ────────────────────────────────────────────────────────────── */

const NOT_ADMIN = fail("forbidden", "Only admins of this conversation can do that.");

export interface ConversationChange {
  name?: string;
  description?: string;
  topic?: string;
  visibility?: Visibility;
  category?: ChannelCategory;
  postingPolicy?: "everyone" | "admins";
  invitePolicy?: "everyone" | "admins";
  isDefault?: boolean;
  spaceId?: string | null;
  archived?: boolean;
  imageFileId?: string | null;
}

export async function updateConversation(viewer: Viewer, conversationId: string, change: ConversationChange): Promise<Result<ConversationDetail>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (access.kind === "direct") return fail("invalid", "A direct conversation has no settings to change.");
  // Everybody in a conversation keeps its topic current; the rest is for admins.
  const topicOnly = Object.keys(change).length === 1 && change.topic !== undefined;
  if (!(topicOnly ? access.can.post && access.seat?.kind === "member" : access.can.manage)) return NOT_ADMIN;
  if (access.archived && change.archived !== false) return fail("invalid", "Reopen the conversation first.");
  const channel = access.kind === "channel";
  const data: Prisma.ChatConversationUncheckedUpdateInput = {};
  if (change.name !== undefined) {
    const name = channel ? channelName(change.name) : change.name.trim();
    if (channel && name.length < 2) return fail("invalid", "Give the channel a name of at least 2 letters.");
    data.name = name;
    if (channel) data.nameKey = name;
  }
  if (change.description !== undefined) data.description = change.description.trim();
  if (change.topic !== undefined) data.topic = change.topic.trim();
  if (change.postingPolicy) data.postingPolicy = change.postingPolicy;
  if (change.invitePolicy) data.invitePolicy = change.invitePolicy;
  if (channel && change.category) data.category = change.category;
  if (channel && change.visibility && change.visibility !== access.visibility) {
    // What was written in confidence stays that way.
    if (access.visibility === "private") return fail("forbidden", "A private channel can't be opened up: people wrote there in confidence. Create a new channel instead.");
    data.visibility = change.visibility;
    if (change.visibility !== "public") data.isDefault = false;
  }
  if (channel && change.isDefault !== undefined) {
    if (!isOrgAdmin(access.orgRole)) return fail("forbidden", "Only admins of the organization decide which channels everybody joins.");
    if (change.isDefault && (data.visibility ?? access.visibility) !== "public") return fail("invalid", "Only a public channel can be for everybody.");
    data.isDefault = change.isDefault;
  }
  if (channel && change.spaceId !== undefined) {
    if (change.spaceId && !(await prisma.chatSpace.findFirst({ where: { id: change.spaceId, organizationId: access.organizationId }, select: { id: true } }))) return fail("not-found", "This space doesn't exist anymore.");
    data.spaceId = change.spaceId;
  }
  if (change.imageFileId !== undefined) {
    if (change.imageFileId && !(await prisma.chatFile.findFirst({ where: { id: change.imageFileId, conversationId, purpose: "image", status: "ready" }, select: { id: true } }))) return fail("invalid", "The picture didn't finish uploading.");
    data.imageFileId = change.imageFileId;
  }
  if (change.archived !== undefined) {
    if (access.isDefault && change.archived) return fail("invalid", "Everybody is in this channel. Turn that off before archiving it.");
    data.archivedAt = change.archived ? new Date() : null;
    // The name is free for a new channel while this one rests.
    if (channel) data.nameKey = change.archived ? null : ((data.name as string | undefined) ?? access.name);
  }
  try {
    await prisma.$transaction(async (tx) => {
      await tx.chatConversation.update({ where: { id: conversationId }, data: { ...data, revision: { increment: 1 } } });
      if (data.isDefault === true) await seatEverybody(tx, conversationId);
    }, TX);
  } catch (error) {
    if (isUniqueViolation(error)) return nameTaken(viewer, access.organizationId, (data.name as string | undefined) ?? access.name);
    throw error;
  }
  if (data.name !== undefined && data.name !== access.name) await appendSystem(conversationId, viewer, { event: "renamed", value: channel ? `#${data.name as string}` : (data.name as string) || "none" });
  if (data.topic !== undefined) await appendSystem(conversationId, viewer, { event: "topic", value: data.topic as string });
  if (change.archived !== undefined && change.archived !== access.archived) {
    if (change.archived) await closeCallsFor(conversationId);
    await appendSystem(conversationId, viewer, { event: change.archived ? "archived" : "unarchived" });
  }
  await writeAudit({ userId: viewer.id, organizationId: access.organizationId, action: "chat.conversation.update", targetType: "conversation", targetId: conversationId, metadata: { fields: Object.keys(change) } });
  publish((await seatsOf(conversationId)).map((seat) => seat.userId), { k: "list" });
  return getConversation(viewer, conversationId);
}

export async function joinChannel(viewer: Viewer, conversationId: string): Promise<Result<ConversationDetail>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (!access.seat) {
    if (!access.can.join) return fail("forbidden", "This channel can't be joined.");
    try {
      await prisma.$executeRaw`
        INSERT INTO "ChatMember" ("id", "conversationId", "userId", "notify", "lastReadSeq", "deliveredSeq")
        SELECT gen_random_uuid()::text, c."id", ${viewer.id}, CASE WHEN c."category" = 'announcement' THEN 'all' ELSE 'mentions' END, c."lastSeq", c."lastSeq"
        FROM "ChatConversation" c WHERE c."id" = ${conversationId} AND c."visibility" = 'public' AND c."archivedAt" IS NULL
        ON CONFLICT ("conversationId", "userId") DO NOTHING`;
    } catch (error) {
      if (isGuardRefusal(error)) return NO_CONVERSATION;
      throw error;
    }
    await appendSystem(conversationId, viewer, { event: "joined" });
    publish([viewer.id], { k: "list" });
  }
  return getConversation(viewer, conversationId);
}

export async function addPeople(viewer: Viewer, conversationId: string, userIds: string[], shareHistory: boolean): Promise<Result<ConversationDetail>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (!access.can.addPeople) return fail("forbidden", access.kind === "direct" ? "Create a group to talk with more people." : "Only admins can add people here.");
  const seats = await seatsOf(conversationId);
  const wanted = [...new Set(userIds)].filter((id) => !seats.some((seat) => seat.userId === id));
  if (wanted.length === 0) return getConversation(viewer, conversationId);
  if (access.kind === "group" && seats.length + wanted.length > MAX_GROUP_MEMBERS) return fail("invalid", `A group can have up to ${MAX_GROUP_MEMBERS} people. Use a channel for more.`);
  const kinds = await eligible(access.organizationId, wanted);
  if (kinds.size !== wanted.length) return fail("invalid", "Somebody you chose isn't in this organization.");
  if (!access.can.inviteGuests && [...kinds.values()].includes("guest")) return fail("forbidden", "Only admins can add guests here.");
  try {
    await seat(access, viewer, [...kinds].map(([userId, kind]) => ({ userId, kind, history: shareHistory })));
  } catch (error) {
    if (isGuardRefusal(error)) return fail("invalid", "Somebody you chose isn't in this organization anymore.");
    throw error;
  }
  const names = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { name: true } });
  await appendSystem(conversationId, viewer, { event: "added", names: names.map((user) => user.name) });
  publish(wanted, { k: "list" });
  later(() => invited(viewer, conversationId, access.kind === "channel" ? `#${access.name}` : access.name || "a group", wanted));
  return getConversation(viewer, conversationId);
}

/** `history` lets them read what was written before. */
export async function seat(access: Access, by: Viewer, people: { userId: string; kind: "member" | "guest"; history: boolean }[], db: Prisma.TransactionClient | typeof prisma = prisma): Promise<void> {
  const now = await db.chatConversation.findUniqueOrThrow({ where: { id: access.id }, select: { lastSeq: true } });
  const level = access.kind === "channel" && access.category !== "announcement" ? "mentions" : "all";
  await db.chatMember.createMany({
    data: people.map((person) => ({ conversationId: access.id, userId: person.userId, kind: person.kind, addedById: by.id, notify: level, historyFromSeq: person.history ? 0 : now.lastSeq, lastReadSeq: now.lastSeq, deliveredSeq: now.lastSeq })),
    skipDuplicates: true,
  });
}

export async function removePerson(viewer: Viewer, conversationId: string, userId: string): Promise<Result> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  const leaving = userId === viewer.id;
  if (access.kind === "direct") return fail("invalid", "Hide this conversation instead. The other person keeps it.");
  if (leaving ? !access.can.leave : !access.can.manage) return leaving ? fail("forbidden", "Everybody in the organization is in this channel. You can mute it.") : NOT_ADMIN;
  const seats = await seatsOf(conversationId);
  const person = seats.find((seat) => seat.userId === userId);
  if (!person) return leaving ? done(undefined) : fail("not-found", "This person isn't in the conversation.");
  if (access.isDefault && person.kind === "member") return fail("invalid", "Everybody in the organization is in this channel.");
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "ChatConversation" WHERE "id" = ${conversationId} FOR UPDATE`;
    await tx.chatMember.deleteMany({ where: { conversationId, userId } });
    // Somebody has to be able to look after it.
    const admins = await tx.chatMember.count({ where: { conversationId, role: "admin" } });
    if (admins === 0) {
      const next = await tx.chatMember.findFirst({ where: { conversationId, kind: "member" }, orderBy: { joinedAt: "asc" }, select: { id: true } });
      if (next) await tx.chatMember.update({ where: { id: next.id }, data: { role: "admin" } });
    }
  }, TX);
  await afterRemoval(userId, [conversationId]);
  await appendSystem(conversationId, viewer, leaving ? { event: "left" } : { event: "removed", names: [person.name] });
  if (!leaving) await writeAudit({ userId: viewer.id, organizationId: access.organizationId, action: "chat.member.remove", targetType: "user", targetId: userId, metadata: { conversationId } });
  return done(undefined);
}

/** What else has to end when somebody loses a seat. */
export async function afterRemoval(userId: string, conversationIds: string[]): Promise<void> {
  if (conversationIds.length === 0) return;
  await Promise.all([closeCallsFor(conversationIds, userId), dropNoticesOf([userId], conversationIds)]);
  for (const id of conversationIds) publish([userId], { k: "gone", c: id });
}

export async function setRole(viewer: Viewer, conversationId: string, userId: string, role: "admin" | "member"): Promise<Result> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (!access.can.manage || access.kind === "direct") return NOT_ADMIN;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "ChatConversation" WHERE "id" = ${conversationId} FOR UPDATE`;
    const person = await tx.chatMember.findUnique({ where: { conversationId_userId: { conversationId, userId } } });
    if (!person) return fail("not-found", "This person isn't in the conversation.");
    if (person.kind === "guest" && role === "admin") return fail("invalid", "Guests can't be admins.");
    if (person.role === "admin" && role === "member" && (await tx.chatMember.count({ where: { conversationId, role: "admin" } })) <= 1) return fail("conflict", "A conversation needs at least one admin.");
    await tx.chatMember.update({ where: { id: person.id }, data: { role } });
    return done(undefined);
  }, TX);
  if (result.ok) {
    await writeAudit({ userId: viewer.id, organizationId: access.organizationId, action: "chat.member.role", targetType: "user", targetId: userId, metadata: { conversationId, role } });
    publish((await seatsOf(conversationId)).map((row) => row.userId), { k: "list" });
  }
  return result;
}

export interface SeatChange {
  notify?: NotifyLevel;
  mutedUntil?: string | null;
  pinned?: boolean;
  hidden?: boolean;
  markedUnread?: boolean;
}

/** How one person sees a conversation. Nobody else notices. */
export async function updateSeat(viewer: Viewer, conversationId: string, change: SeatChange): Promise<Result> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access?.seat) return NO_CONVERSATION;
  await prisma.chatMember.update({
    where: { conversationId_userId: { conversationId, userId: viewer.id } },
    data: {
      ...(change.notify ? { notify: change.notify } : {}),
      ...(change.mutedUntil !== undefined ? { mutedUntil: change.mutedUntil ? new Date(change.mutedUntil) : null } : {}),
      ...(change.pinned !== undefined ? { pinnedAt: change.pinned ? new Date() : null } : {}),
      ...(change.hidden !== undefined ? { archivedAt: change.hidden ? new Date() : null } : {}),
      ...(change.markedUnread !== undefined ? { markedUnread: change.markedUnread } : {}),
    },
  });
  if (change.hidden || change.mutedUntil) later(() => settleNotices(viewer.id, { sourceId: conversationId }));
  publish([viewer.id], { k: "list" });
  return done(undefined);
}

/** People one can start a conversation with, or add to one. */
export async function findPeople(viewer: Viewer, organizationId: string, query: string): Promise<Result<PersonView[]>> {
  if (!(await getMembership(viewer.id, organizationId))) return done([]);
  const match = query ? { OR: [{ name: { contains: query, mode: "insensitive" as const } }, { email: { contains: query, mode: "insensitive" as const } }] } : {};
  const people = await prisma.user.findMany({
    where: { ...match, AND: { OR: [{ memberships: { some: { organizationId } } }, { chatGuestAccess: { some: { organizationId, revokedAt: null } } }] } },
    select: { id: true, name: true, email: true, memberships: { where: { organizationId }, select: { id: true } }, chatGuestAccess: { where: { organizationId }, select: { company: true } } },
    orderBy: { name: "asc" },
    take: 50,
  });
  return done(people.map((person) => ({ id: person.id, name: person.name, email: person.email, guest: person.memberships.length === 0, ...(person.chatGuestAccess[0]?.company ? { company: person.chatGuestAccess[0].company } : {}) })));
}

