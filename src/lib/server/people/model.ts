import { z } from "zod";

/**
 * People & Relationships: vocabulary, normalization and request shapes.
 * A person is recognized by exact identities (address, phone, provider id),
 * one owner each per user, enforced by the database. Merging two people is
 * always somebody's decision.
 */

/** Text for a `contains` filter: the database would read % and _ as wildcards. */
export function literal(text: string) {
  return text.replace(/[\\%_]/g, "\\$&");
}

export const IDENTITY_KINDS = ["email", "phone", "provider-id"] as const;
export type IdentityKind = (typeof IDENTITY_KINDS)[number];

export const IDENTITY_LABELS = ["work", "personal", "mobile", "other"] as const;
export type IdentityLabel = (typeof IDENTITY_LABELS)[number];

export const NOTE_VISIBILITIES = ["private", "shared"] as const;
export type NoteVisibility = (typeof NOTE_VISIBILITIES)[number];

export const CONTACT_SORTS = ["recent", "name", "added"] as const;
export type ContactSort = (typeof CONTACT_SORTS)[number];

export const TIMELINE_EVENT_TYPES = ["email", "chat", "meeting", "decision", "action", "document", "note", "follow-up", "milestone"] as const;
export type TimelineEventType = (typeof TIMELINE_EVENT_TYPES)[number];

/** Who a follow-up waits on: me, them, or a reply. */
export const FOLLOW_UP_DIRECTIONS = ["mine", "theirs", "waiting"] as const;
export type FollowUpDirection = (typeof FOLLOW_UP_DIRECTIONS)[number];

export const AVATAR_TOKENS = ["brand", "sky", "emerald", "amber", "violet", "rose", "slate"] as const;

/** Fields whose origin is remembered. */
export const TRACKED_FIELDS = ["name", "title", "phone", "location", "website", "organization"] as const;
export type TrackedField = (typeof TRACKED_FIELDS)[number];
export type FieldSources = Partial<Record<TrackedField, { source: string; at: string }>>;

export function readFieldSources(json: string): FieldSources {
  try {
    return JSON.parse(json) as FieldSources;
  } catch {
    return {};
  }
}

export function markFields(json: string, fields: readonly TrackedField[], source: string, now = new Date()): string {
  const at = now.toISOString();
  return JSON.stringify({ ...readFieldSources(json), ...Object.fromEntries(fields.map((field) => [field, { source, at }])) });
}

/* ─── Normalization ─────────────────────────────────────────────────────── */

export const normalizeEmail = (raw: string): string => raw.trim().toLowerCase();

/** Digits and a leading +. Anything shorter than six digits is not a phone number. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length < 6 ? "" : `${raw.trim().startsWith("+") ? "+" : ""}${digits}`;
}

/** Case- and space-insensitive key for names that must be unique. */
export const labelKey = (raw: string): string => raw.trim().toLowerCase().replace(/\s+/g, " ");

export const isValidEmail = (raw: string): boolean => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(raw.trim());

/** An http(s) address, or null. "example.com" becomes "https://example.com". */
export function normalizeWebsite(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") ? url.toString().replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

/* ─── Request shapes ────────────────────────────────────────────────────── */

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().max(max);
const when = z.iso.datetime();
const email = text(320).refine(isValidEmail, "Enter a valid email address.");
const website = text(300).refine((value) => value === "" || normalizeWebsite(value) !== null, "Enter a web address like example.com.");

export const contactCreateSchema = z.object({
  name: text(120).min(1, "Enter a name."),
  emailAddress: email,
  title: text(120).default(""),
  organization: text(160).default(""),
  phone: text(40).default(""),
  location: text(120).default(""),
  website: website.default(""),
  avatarToken: z.enum(AVATAR_TOKENS).default("brand"),
  tagIds: z.array(id).max(20).default([]),
  note: text(8000).default(""),
});
export type ContactCreateInput = z.output<typeof contactCreateSchema>;

export const contactUpdateSchema = z.object({
  name: text(120).min(1, "Enter a name.").optional(),
  emailAddress: email.optional(),
  title: text(120).optional(),
  organization: text(160).optional(),
  phone: text(40).optional(),
  location: text(120).optional(),
  website: website.optional(),
  avatarToken: z.enum(AVATAR_TOKENS).optional(),
  /** The full set of tags, when given. */
  tagIds: z.array(id).max(20).optional(),
});
export type ContactUpdateInput = z.output<typeof contactUpdateSchema>;

export const organizationUpdateSchema = z.object({
  name: text(160).min(1, "Enter a name.").optional(),
  website: website.optional(),
  industry: text(120).optional(),
  description: text(4000).optional(),
  phone: text(40).optional(),
  email: z.union([z.literal(""), email]).optional(),
  location: text(160).optional(),
  logoToken: z.enum(AVATAR_TOKENS).optional(),
  notes: text(8000).optional(),
  tagIds: z.array(id).max(20).optional(),
  archived: z.boolean().optional(),
});
export type OrganizationUpdateInput = z.output<typeof organizationUpdateSchema>;
export const organizationCreateSchema = organizationUpdateSchema.omit({ archived: true }).extend({ name: text(160).min(1, "Enter a name.") });
export type OrganizationCreateInput = z.output<typeof organizationCreateSchema>;

export const tagSchema = z.object({ label: text(40).min(1, "Enter a name for the tag."), colorToken: z.enum(AVATAR_TOKENS).default("slate") });

export const followUpCreateSchema = z.object({
  title: text(200).min(1, "Say what the follow-up is."),
  detail: text(2000).default(""),
  dueAt: when.nullable().default(null),
  reminderAt: when.nullable().default(null),
  direction: z.enum(FOLLOW_UP_DIRECTIONS).default("mine"),
});
export type FollowUpCreateInput = z.output<typeof followUpCreateSchema>;

export const followUpPatchSchema = z.object({
  title: text(200).min(1).optional(),
  detail: text(2000).nullable().optional(),
  dueAt: when.nullable().optional(),
  reminderAt: when.nullable().optional(),
  direction: z.enum(FOLLOW_UP_DIRECTIONS).optional(),
  status: z.enum(["open", "done", "dismissed", "snoozed"]).optional(),
  snoozedUntil: when.nullable().optional(),
  completionNotes: text(2000).optional(),
});

const affiliation = {
  title: text(120).default(""),
  startDate: when.nullable().default(null),
  endDate: when.nullable().default(null),
  isPrimary: z.boolean().default(false),
};

/** Every change to what hangs on a contact. */
export const contactOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("star"), value: z.boolean() }),
  z.object({ op: z.literal("archive"), value: z.boolean() }),
  z.object({ op: z.literal("add-tag"), tagId: id }),
  z.object({ op: z.literal("remove-tag"), tagId: id }),
  z.object({ op: z.literal("add-identity"), kind: z.enum(["email", "phone"]), value: text(320).min(1), label: z.enum(IDENTITY_LABELS).default("work") }),
  z.object({ op: z.literal("remove-identity"), identityId: id }),
  z.object({ op: z.literal("add-affiliation"), organizationName: text(160).min(1, "Enter an organization."), ...affiliation }),
  z.object({ op: z.literal("update-affiliation"), affiliationId: id, ...affiliation }),
  z.object({ op: z.literal("remove-affiliation"), affiliationId: id }),
  z.object({ op: z.literal("save-note"), noteId: id.nullable(), body: z.string().max(40_000), baseUpdatedAt: when.nullable().default(null) }),
  z.object({ op: z.literal("note-visibility"), noteId: id, organizationId: id.nullable() }),
  z.object({ op: z.literal("pin-note"), noteId: id, value: z.boolean() }),
  z.object({ op: z.literal("delete-note"), noteId: id }),
  z.object({ op: z.literal("add-follow-up"), ...followUpCreateSchema.shape }),
  z.object({ op: z.literal("action-status"), meetingId: id, actionId: id, done: z.boolean() }),
]);
export type ContactOp = z.output<typeof contactOpSchema>;

export type Result<T = object> = ({ ok: true } & T) | { ok: false; code: "not-found" | "conflict" | "invalid" | "forbidden"; message: string; contactId?: string };
export const fail = (code: "not-found" | "conflict" | "invalid" | "forbidden", message: string, contactId?: string) =>
  ({ ok: false, code, message, ...(contactId ? { contactId } : {}) }) as const;
export const statusOf = (code: string): number => ({ "not-found": 404, conflict: 409, forbidden: 403 })[code] ?? 400;
