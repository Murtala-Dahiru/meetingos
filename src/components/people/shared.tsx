"use client";

import { AVATAR_TOKEN_CLASSES } from "@/lib/server/people/model";
import { cn, getInitials } from "@/lib/utils";

/**
 * Shared People UI primitives — avatar tokens, tag chips, an ops client and
 * a few date formats. Kept small on purpose: the design system does the work.
 */

export function ContactAvatar({
  name,
  token = "brand",
  size = "md",
  className,
}: {
  name: string;
  token?: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  const sizes = { sm: "size-8 text-[13px]", md: "size-10 text-sm", lg: "size-12 text-base", xl: "size-16 text-xl" };
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 select-none items-center justify-center rounded-full border font-medium",
        AVATAR_TOKEN_CLASSES[token] ?? AVATAR_TOKEN_CLASSES.brand,
        sizes[size],
        className,
      )}
    >
      {getInitials(name)}
    </span>
  );
}

export function OrgAvatar({ name, token = "brand", className }: { name: string; token?: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 select-none items-center justify-center rounded-xl border font-semibold",
        AVATAR_TOKEN_CLASSES[token] ?? AVATAR_TOKEN_CLASSES.brand,
        className,
      )}
    >
      {getInitials(name)}
    </span>
  );
}

export function TagChip({ label, colorToken }: { label: string; colorToken?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0 text-2xs font-medium",
        AVATAR_TOKEN_CLASSES[colorToken ?? "brand"] ?? AVATAR_TOKEN_CLASSES.brand,
      )}
    >
      {label}
    </span>
  );
}

/** Human date label without inventing precision: "today", "3d ago", "12 Jan". */
export function relativeDay(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  const now = new Date();
  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (days <= 0) {
    if (date > now && days >= -1) return "today";
    if (date <= now && days >= 0) return "today";
    const future = Math.ceil((date.getTime() - now.getTime()) / 86_400_000);
    if (future === 1) return "tomorrow";
    if (future < 7) return `in ${future}d`;
    return formatDate(date);
  }
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return formatDate(date);
}

export function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatMonthGroup(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date(iso));
}

/** POST one typed op to a contact's op endpoint. Throws never — returns errors. */
export interface OpResult {
  ok: boolean;
  message?: string;
  code?: string;
}

export async function contactOp(contactId: string, op: Record<string, unknown>): Promise<OpResult> {
  try {
    const response = await fetch(`/api/people/${contactId}/ops`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(op),
    });
    return (await response.json()) as OpResult;
  } catch {
    return { ok: false, message: "The request was interrupted. Please try again." };
  }
}

export function timeAgoShort(iso: string | null): string {
  if (!iso) return "—";
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  return relativeDay(iso);
}
