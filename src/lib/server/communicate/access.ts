import { Prisma } from "@prisma/client";
import { DEFAULT_POLICY, type ConversationAbilities, type ConversationKind, type PolicyView, type Visibility } from "@/lib/communicate/model";
import { prisma } from "@/lib/server/db";
import { can as orgCan, isOrgRole, type OrgRole } from "@/lib/server/tenant";

/**
 * Who may do what in a conversation. The only place that decides it: the
 * API, search, files, calls and AI all ask here, and nothing the browser
 * says about membership or roles is used.
 *
 * A seat alone is not enough. It counts only while the person belongs to the
 * organization, or is a guest whose access was not withdrawn. The database
 * removes such seats itself (see the migration); checking again here means a
 * missed clean-up can't open anything.
 */

export interface Viewer {
  id: string;
  name: string;
  email: string;
}

export type FailCode = "not-found" | "forbidden" | "invalid" | "conflict" | "expired" | "unavailable" | "rate-limited";
export type Result<T = undefined> = { ok: true; data: T } | { ok: false; code: FailCode; message: string };
export const fail = (code: FailCode, message: string): { ok: false; code: FailCode; message: string } => ({ ok: false, code, message });
export const done = <T>(data: T): { ok: true; data: T } => ({ ok: true, data });

export const NO_CONVERSATION = fail("not-found", "This conversation doesn't exist, or you don't have access to it.");

/** Several round trips to a distant database fit in this. */
export const TX = { maxWait: 15_000, timeout: 60_000 };

export const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || (error.code === "P2010" && /23505/.test(error.message)));
/** A database guard refused: the seat or the grant ended a moment ago. */
export const isGuardRefusal = (error: unknown): boolean => error instanceof Error && /tenant_violation/.test(error.message);

export interface Seat {
  role: "admin" | "member";
  kind: "member" | "guest";
  historyFromSeq: number;
  lastReadSeq: number;
}

export interface Access {
  id: string;
  organizationId: string;
  organizationName: string;
  personalOrg: boolean;
  kind: ConversationKind;
  visibility: Visibility;
  category: string;
  name: string;
  spaceId: string | null;
  archived: boolean;
  isDefault: boolean;
  seat: Seat | null;
  orgRole: OrgRole | null;
  policy: PolicyView;
  can: ConversationAbilities;
  /** Messages at or below this number are not shown to the viewer. */
  historyFromSeq: number;
}

interface AccessRow {
  id: string;
  organizationId: string;
  organizationName: string;
  personal: boolean;
  kind: string;
  visibility: string;
  category: string;
  name: string;
  spaceId: string | null;
  archivedAt: Date | null;
  isDefault: boolean;
  postingPolicy: string;
  invitePolicy: string;
  seatRole: string | null;
  seatKind: string | null;
  historyFromSeq: number | null;
  lastReadSeq: number | null;
  orgRole: string | null;
  guest: boolean;
  policy: Partial<PolicyView> | null;
}

type Db = Prisma.TransactionClient | typeof prisma;

export function abilities(row: {
  kind: string;
  visibility: string;
  archived: boolean;
  isDefault: boolean;
  postingPolicy: string;
  invitePolicy: string;
  seat: Seat | null;
  orgRole: OrgRole | null;
  policy: PolicyView;
}): ConversationAbilities {
  const { seat, orgRole, policy } = row;
  const orgAdmin = orgRole === "owner" || orgRole === "admin";
  const insider = seat?.kind === "member";
  // Organization admins look after channels they can see. A private channel
  // they are not in stays closed to them.
  const manage = insider ? seat.role === "admin" || (row.kind === "channel" && orgAdmin) : seat === null && orgAdmin && row.kind === "channel" && row.visibility === "public";
  const open = seat !== null && !row.archived;
  return {
    post: open && (row.postingPolicy !== "admins" || manage),
    react: open,
    manage,
    join: seat === null && orgRole !== null && row.kind === "channel" && row.visibility === "public" && !row.archived,
    leave: seat !== null && row.kind !== "direct" && !(row.isDefault && insider),
    addPeople: open && insider && row.kind !== "direct" && (row.invitePolicy !== "admins" || manage),
    inviteGuests: open && insider && row.kind !== "direct" && (row.invitePolicy !== "admins" || manage) && (policy.inviteGuests === "everyone" || orgAdmin),
    mentionEveryone: open && row.kind !== "direct" && insider && (policy.mentionEveryone === "everyone" || manage),
    deleteAny: manage && row.kind !== "direct",
    call: open,
  };
}

/** Null when the viewer may not know that the conversation exists. */
export async function loadAccess(viewerId: string, conversationId: string, db: Db = prisma): Promise<Access | null> {
  const rows = await db.$queryRaw<AccessRow[]>`
    SELECT c."id", c."organizationId", o."name" AS "organizationName", o."personal", c."kind", c."visibility", c."category", c."name", c."spaceId",
           c."archivedAt", c."isDefault", c."postingPolicy", c."invitePolicy",
           s."role" AS "seatRole", s."kind" AS "seatKind", s."historyFromSeq", s."lastReadSeq",
           m."role" AS "orgRole", (g."id" IS NOT NULL) AS "guest", to_jsonb(p) AS "policy"
    FROM "ChatConversation" c
    JOIN "Organization" o ON o."id" = c."organizationId"
    LEFT JOIN "ChatMember" s ON s."conversationId" = c."id" AND s."userId" = ${viewerId}
    LEFT JOIN "Membership" m ON m."organizationId" = c."organizationId" AND m."userId" = ${viewerId}
    LEFT JOIN "ChatGuest" g ON g."organizationId" = c."organizationId" AND g."userId" = ${viewerId} AND g."revokedAt" IS NULL
    LEFT JOIN "ChatPolicy" p ON p."organizationId" = c."organizationId"
    WHERE c."id" = ${conversationId}`;
  const row = rows[0];
  if (!row) return null;
  const orgRole: OrgRole | null = row.orgRole ? (isOrgRole(row.orgRole) ? row.orgRole : "member") : null;
  const seatHolds = row.seatRole !== null && (row.seatKind === "guest" ? row.guest || orgRole !== null : orgRole !== null);
  const seat: Seat | null = seatHolds
    ? {
        role: row.seatRole === "admin" ? "admin" : "member",
        // A guest who has since joined the organization is one of its members.
        kind: orgRole !== null ? "member" : "guest",
        historyFromSeq: row.historyFromSeq ?? 0,
        lastReadSeq: row.lastReadSeq ?? 0,
      }
    : null;
  const listed = row.kind === "channel" && row.visibility === "public" && orgRole !== null;
  if (!seat && !listed) return null;
  const policy = policyOf(row.policy);
  return {
    id: row.id,
    organizationId: row.organizationId,
    organizationName: row.organizationName,
    personalOrg: row.personal,
    kind: row.kind as ConversationKind,
    visibility: row.visibility as Visibility,
    category: row.category,
    name: row.name,
    spaceId: row.spaceId,
    archived: row.archivedAt !== null,
    isDefault: row.isDefault,
    seat,
    orgRole,
    policy,
    can: abilities({ ...row, archived: row.archivedAt !== null, seat, orgRole, policy }),
    historyFromSeq: seat?.historyFromSeq ?? 0,
  };
}

export function policyOf(row: Partial<PolicyView> | null | undefined): PolicyView {
  if (!row) return DEFAULT_POLICY;
  const out = { ...DEFAULT_POLICY };
  for (const key of Object.keys(DEFAULT_POLICY) as (keyof PolicyView)[]) {
    if (row[key] !== undefined) (out as Record<string, unknown>)[key] = row[key];
  }
  return out;
}

export async function loadPolicy(organizationId: string): Promise<PolicyView> {
  return policyOf((await prisma.chatPolicy.findUnique({ where: { organizationId } })) as Partial<PolicyView> | null);
}

export const isOrgAdmin = (role: OrgRole | null) => role !== null && orgCan(role, "audit.view");

/**
 * The conversations a person may read right now, as an SQL condition on "c".
 * Lists, search and AI use this one, so they can't show what opening the
 * conversation would refuse.
 */
export const readableSql = (viewerId: string) => Prisma.sql`(
  EXISTS (
    SELECT 1 FROM "ChatMember" rs WHERE rs."conversationId" = c."id" AND rs."userId" = ${viewerId} AND (
      EXISTS (SELECT 1 FROM "Membership" rm WHERE rm."organizationId" = c."organizationId" AND rm."userId" = ${viewerId})
      OR (rs."kind" = 'guest' AND EXISTS (SELECT 1 FROM "ChatGuest" rg WHERE rg."organizationId" = c."organizationId" AND rg."userId" = ${viewerId} AND rg."revokedAt" IS NULL))
    )
  )
  OR (c."kind" = 'channel' AND c."visibility" = 'public' AND EXISTS (SELECT 1 FROM "Membership" rm WHERE rm."organizationId" = c."organizationId" AND rm."userId" = ${viewerId}))
)`;

/** From where on a person sees the history of conversation "c". */
export const historyFromSql = (viewerId: string) =>
  Prisma.sql`COALESCE((SELECT hs."historyFromSeq" FROM "ChatMember" hs WHERE hs."conversationId" = c."id" AND hs."userId" = ${viewerId}), 0)`;

/** Everybody who holds a seat that counts. Addressees of events and notifications. */
export async function seatsOf(conversationId: string, db: Db = prisma) {
  return db.$queryRaw<{ userId: string; name: string; email: string; role: string; kind: string; company: string | null; historyFromSeq: number; lastReadSeq: number; deliveredSeq: number; notify: string; mutedUntil: Date | null; joinedAt: Date }[]>`
    SELECT s."userId", u."name", u."email", s."role", CASE WHEN m."id" IS NULL THEN 'guest' ELSE 'member' END AS "kind", g."company",
           s."historyFromSeq", s."lastReadSeq", s."deliveredSeq", s."notify", s."mutedUntil", s."joinedAt"
    FROM "ChatMember" s
    JOIN "ChatConversation" c ON c."id" = s."conversationId"
    JOIN "User" u ON u."id" = s."userId"
    LEFT JOIN "Membership" m ON m."organizationId" = c."organizationId" AND m."userId" = s."userId"
    LEFT JOIN "ChatGuest" g ON g."organizationId" = c."organizationId" AND g."userId" = s."userId" AND g."revokedAt" IS NULL
    WHERE s."conversationId" = ${conversationId} AND (m."id" IS NOT NULL OR (s."kind" = 'guest' AND g."id" IS NOT NULL))
    ORDER BY s."joinedAt", s."id"`;
}
export type SeatRow = Awaited<ReturnType<typeof seatsOf>>[number];
