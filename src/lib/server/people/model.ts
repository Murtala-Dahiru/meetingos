import { z } from "zod";

/**
 * People & Relationships (Phase 8) — shared model, normalization and API
 * schemas. Identity resolution stays exact-match: an email/phone/provider id
 * points at exactly one contact per user (database-enforced), and merging is
 * always a human decision.
 */

export const IDENTITY_KINDS = ["email", "phone", "provider-id"] as const;
export type IdentityKind = (typeof IDENTITY_KINDS)[number];

export const IDENTITY_LABELS = ["work", "personal", "mobile", "other"] as const;
export type IdentityLabel = (typeof IDENTITY_LABELS)[number];

export const IDENTITY_SOURCES = ["inbox", "calendar", "meetings", "manual", "import"] as const;
export type IdentitySource = (typeof IDENTITY_SOURCES)[number];

export const NOTE_VISIBILITIES = ["private", "shared"] as const;
export type NoteVisibility = (typeof NOTE_VISIBILITIES)[number];

export const CONTACT_SORTS = ["recent", "name", "added"] as const;
export type ContactSort = (typeof CONTACT_SORTS)[number];

export const TIMELINE_EVENT_TYPES = [
  "email",
  "meeting",
  "event",
  "decision",
  "action",
  "document",
  "note",
  "follow-up",
] as const;
export type TimelineEventType = (typeof TIMELINE_EVENT_TYPES)[number];

export const AVATAR_TOKENS = ["brand", "sky", "emerald", "amber", "violet", "rose", "slate"] as const;
export type AvatarToken = (typeof AVATAR_TOKENS)[number];

/** Avatar color classes per token — restrained, on-system. */
export const AVATAR_TOKEN_CLASSES: Record<string, string> = {
  brand: "bg-brand-50 text-brand-700 border-brand-200",
  sky: "bg-sky-50 text-sky-700 border-sky-200",
  emerald: "bg-emerald-50 text-emerald-700 border-emerald-200",
  amber: "bg-amber-50 text-amber-700 border-amber-200",
  violet: "bg-violet-50 text-violet-700 border-violet-200",
  rose: "bg-rose-50 text-rose-700 border-rose-200",
  slate: "bg-slate-100 text-slate-700 border-slate-300",
};

/* ─── Normalization ─────────────────────────────────────────────────────── */

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Phone normalization: keep digits and a leading +. */
export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  const plus = trimmed.startsWith("+");
  const digits = trimmed.replace(/[^\d]/g, "");
  if (!digits) return "";
  return `${plus ? "+" : ""}${digits}`;
}

/** Case/space-insensitive key for unique natural labels. */
export function labelKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

/* ─── API schemas ───────────────────────────────────────────────────────── */

export const identityInputSchema = z.object({
  kind: z.enum(IDENTITY_KINDS),
  value: z.string().min(3).max(320),
  label: z.enum(IDENTITY_LABELS).default("work"),
});

export const contactCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  emailAddress: z.string().trim().min(3).max(320).refine(isValidEmail, "Enter a valid email address"),
  title: z.string().trim().max(120).optional().default(""),
  organization: z.string().trim().max(160).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  location: z.string().trim().max(120).optional().default(""),
  avatarToken: z.enum(AVATAR_TOKENS).default("brand"),
  notes: z.string().max(8000).optional().default(""),
  tagIds: z.array(z.string()).max(20).optional().default([]),
  organizationId: z.string().optional().nullable(),
  affiliationTitle: z.string().trim().max(120).optional().default(""),
});

export const contactUpdateSchema = contactCreateSchema.partial().extend({
  isStarred: z.boolean().optional(),
});

export const organizationCreateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  website: z.string().trim().max(300).optional().default(""),
  industry: z.string().trim().max(120).optional().default(""),
  description: z.string().max(4000).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  email: z.string().trim().max(320).optional().default(""),
  location: z.string().trim().max(160).optional().default(""),
  logoToken: z.enum(AVATAR_TOKENS).default("brand"),
  notes: z.string().max(4000).optional().default(""),
});

export const organizationUpdateSchema = organizationCreateSchema.partial();

export const affiliationInputSchema = z.object({
  organizationId: z.string(),
  title: z.string().trim().max(120).optional().default(""),
  startDate: z.string().datetime().optional().nullable(),
  endDate: z.string().datetime().optional().nullable(),
  isPrimary: z.boolean().optional().default(false),
  notes: z.string().max(2000).optional().default(""),
});

export const tagCreateSchema = z.object({
  label: z.string().trim().min(1).max(40),
  colorToken: z.enum(AVATAR_TOKENS).default("brand"),
});

export const noteCreateSchema = z.object({
  body: z.string().trim().min(1).max(8000),
  visibility: z.enum(NOTE_VISIBILITIES).default("private"),
  pinned: z.boolean().optional().default(false),
});

export const noteUpdateSchema = noteCreateSchema.partial();

export const followUpCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  detail: z.string().trim().max(2000).optional().default(""),
  dueAt: z.string().datetime().optional().nullable(),
});

export type ContactCreateInput = z.infer<typeof contactCreateSchema>;
export type ContactUpdateInput = z.infer<typeof contactUpdateSchema>;
export type OrganizationCreateInput = z.infer<typeof organizationCreateSchema>;
export type AffiliationInput = z.infer<typeof affiliationInputSchema>;
export type NoteCreateInput = z.infer<typeof noteCreateSchema>;
export type FollowUpCreateInput = z.infer<typeof followUpCreateSchema>;
