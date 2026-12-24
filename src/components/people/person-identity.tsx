"use client";

import { BadgeCheck } from "lucide-react";
import { useChat, useWatch } from "@/components/communicate/chat-provider";
import { PRESENCE_LABEL, PresenceDot } from "@/components/communicate/shared";
import { Avatar } from "@/components/ui/avatar";
import type { PersonCard } from "@/lib/people/identity";
import { cn } from "@/lib/utils";
import { PersonMark } from "./shared";

/** How a person looks and is named, the same on the card, the panel and the page. */

const PHOTO = { xs: "size-6 text-2xs", md: "size-9 text-[13px]", lg: "size-10 text-sm", xl: "size-14 text-title-3" };

export function PersonFace({ name, photo, avatarToken = "brand", userId = null, size = "lg", className }: { name: string; photo?: string | null; avatarToken?: string; userId?: string | null; size?: keyof typeof PHOTO; className?: string }) {
  const state = useChat((chat) => (userId ? chat.presence[userId]?.state : undefined));
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {photo ? <Avatar name={name} src={photo} className={PHOTO[size]} aria-hidden="true" /> : <PersonMark name={name} token={avatarToken} size={size} />}
      {state ? <PresenceDot state={state} className={cn("absolute box-content ring-2 ring-elevated", size === "xl" ? "bottom-0 right-0 size-3" : "-bottom-0.5 -right-0.5")} /> : null}
    </span>
  );
}

const RELATION: Partial<Record<NonNullable<PersonCard["relation"]>, string>> = { self: "You", colleague: "Colleague", connection: "Connected", conversation: "In a conversation with you", met: "Met in a meeting", found: "On MeetingOS" };

/** What this person is to the viewer, in words. */
export function relationText(card: PersonCard): string {
  if (card.relation) return RELATION[card.relation]!;
  if (card.sharedBy.length) return `Shared by ${[...new Set(card.sharedBy.map((item) => item.name))].join(" and ")}`;
  return card.kind === "contact" ? "Your contact" : "Not in your people";
}

export function PersonIdentity({ card, size = "xl", heading: Heading = "h2" }: { card: PersonCard; size?: "lg" | "xl"; heading?: "h1" | "h2" | "p" }) {
  useWatch(card.userId ? [card.userId] : []);
  const presence = useChat((chat) => (card.userId ? chat.presence[card.userId]?.state : undefined));
  return (
    <div className="flex min-w-0 items-start gap-3.5">
      <PersonFace name={card.name} photo={card.photo} avatarToken={card.avatarToken} userId={card.userId} size={size} />
      <div className="min-w-0 flex-1">
        <Heading className={cn("flex items-center gap-1.5 font-semibold text-foreground", Heading === "h1" ? "text-title-2" : "text-[15px] leading-5")}>
          <span className="min-w-0 break-words">{card.name}</span>
          {card.verified ? <span title="Verified account" className="inline-flex shrink-0"><BadgeCheck role="img" aria-label="Verified account" className="size-4 text-brand-700" strokeWidth={1.8} /></span> : null}
        </Heading>
        {card.handle || card.preferredName ? <p className="break-words text-[13px] text-muted-foreground">{[card.handle ? `@${card.handle}` : null, card.preferredName ? `goes by ${card.preferredName}` : null].filter(Boolean).join(", ")}</p> : null}
        {card.title || card.organization ? <p className="mt-0.5 break-words text-[13px] text-foreground">{[card.title, card.organization].filter(Boolean).join(", ")}</p> : null}
        <p className="mt-0.5 text-caption text-muted-foreground">{[presence ? PRESENCE_LABEL[presence] : null, relationText(card)].filter(Boolean).join(", ")}</p>
      </div>
    </div>
  );
}
