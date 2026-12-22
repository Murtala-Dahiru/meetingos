"use client";

/**
 * Participants panel — roster with roles, media states, raised hands and
 * connection quality, plus host controls (mute request, remove, promote)
 * and the waiting-room queue with admit / deny / admit all.
 */

import * as React from "react";
import { BadgeCheck, Hand, MicOff, Search, ShieldCheck, UserX, VideoOff } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { EngineParticipant } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

export interface WaitingGuest {
  id: string;
  name: string;
  requestedAt: string;
}

export function MeetingParticipantsPanel({
  participants,
  waiting,
  isHost,
  locked,
  onAdmit,
  onDeny,
  onAdmitAll,
  onMuteRequest,
  onRemove,
  onPromote,
  onDemote,
  onToggleLock,
  className,
}: {
  participants: EngineParticipant[];
  waiting: WaitingGuest[];
  isHost: boolean;
  locked: boolean;
  onAdmit: (admissionId: string) => void;
  onDeny: (admissionId: string) => void;
  onAdmitAll: () => void;
  onMuteRequest: (participantId: string) => void;
  onRemove: (participantId: string) => void;
  onPromote: (participantId: string) => void;
  onDemote: (participantId: string) => void;
  onToggleLock: () => void;
  className?: string;
}) {
  const [query, setQuery] = React.useState("");

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...participants].sort((a, b) => {
      // Raised hands first, then hosts, then speaking, then name.
      if (a.handRaised !== b.handRaised) return a.handRaised ? -1 : 1;
      const hostA = a.role === "host" || a.role === "cohost" ? 0 : 1;
      const hostB = b.role === "host" || b.role === "cohost" ? 0 : 1;
      if (hostA !== hostB) return hostA - hostB;
      if (a.speaking !== b.speaking) return a.speaking ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    if (!q) return sorted;
    return sorted.filter((p) => p.name.toLowerCase().includes(q));
  }, [participants, query]);

  const handsRaised = participants.filter((p) => p.handRaised);

  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)}>
      {isHost ? (
        <div className="space-y-3 border-b p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Host controls</h3>
            <Button
              type="button"
              variant={locked ? "primary" : "outline"}
              size="sm"
              onClick={onToggleLock}
            >
              {locked ? "Unlock meeting" : "Lock meeting"}
            </Button>
          </div>
          {waiting.length > 0 ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold text-amber-900">
                  Waiting room ({waiting.length})
                </p>
                <Button type="button" size="sm" variant="outline" onClick={onAdmitAll}>
                  Admit all
                </Button>
              </div>
              <ul className="space-y-2">
                {waiting.map((guest) => (
                  <li key={guest.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-amber-950">{guest.name}</span>
                    <span className="flex shrink-0 gap-1">
                      <Button type="button" size="sm" onClick={() => onAdmit(guest.id)}>
                        Admit
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => onDeny(guest.id)}>
                        Deny
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="border-b p-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search participants…"
            aria-label="Search participants"
            className="pl-8"
          />
        </div>
      </div>

      {handsRaised.length > 0 ? (
        <div className="border-b bg-brand-600/5 p-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-brand-800">
            <Hand className="size-3.5" aria-hidden="true" />
            Raised hands ({handsRaised.length})
          </p>
          <p className="text-xs text-muted-foreground">
            {handsRaised.map((p) => p.name).join(", ")}
          </p>
        </div>
      ) : null}

      <ul className="flex-1 overflow-y-auto p-2" aria-label="Participants">
        {filtered.map((participant) => (
          <li
            key={participant.identity}
            className="group flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-surface"
            data-participant={participant.name}
          >
            <div className="relative shrink-0">
              <Avatar name={participant.name} className="size-9 text-sm" />
              {participant.speaking ? (
                <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-background bg-emerald-500" aria-label="Speaking" />
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-medium">
                  {participant.name}
                  {participant.isLocal ? " (you)" : ""}
                </span>
                {participant.role === "host" ? (
                  <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px]">
                    <ShieldCheck className="size-3" aria-hidden="true" /> Host
                  </Badge>
                ) : participant.role === "cohost" ? (
                  <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px]">
                    <BadgeCheck className="size-3" aria-hidden="true" /> Co-host
                  </Badge>
                ) : null}
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                {participant.handRaised ? (
                  <span className="flex items-center gap-1 font-medium text-brand-700">
                    <Hand className="size-3" aria-hidden="true" /> Hand raised
                  </span>
                ) : null}
                {!participant.audioEnabled ? (
                  <span className="flex items-center gap-1">
                    <MicOff className="size-3" aria-hidden="true" /> Muted
                  </span>
                ) : null}
                {!participant.videoEnabled ? (
                  <span className="flex items-center gap-1">
                    <VideoOff className="size-3" aria-hidden="true" /> Camera off
                  </span>
                ) : null}
              </div>
            </div>

            {isHost && !participant.isLocal && participant.role !== "host" ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Controls for ${participant.name}`}>
                    ⋯
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => onMuteRequest(participant.identity)}>
                    <MicOff className="mr-2 size-4" /> Ask to unmute/mute
                  </DropdownMenuItem>
                  {participant.role === "cohost" ? (
                    <DropdownMenuItem onClick={() => onDemote(participant.identity)}>
                      <BadgeCheck className="mr-2 size-4" /> Demote to participant
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => onPromote(participant.identity)}>
                      <ShieldCheck className="mr-2 size-4" /> Promote to co-host
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem className="text-red-600 focus:text-red-600" onClick={() => onRemove(participant.identity)}>
                    <UserX className="mr-2 size-4" /> Remove from meeting
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </li>
        ))}
      </ul>

      <p className="border-t p-3 text-xs text-muted-foreground">
        {participants.length} in the meeting{waiting.length > 0 ? ` · ${waiting.length} waiting` : ""}
        {locked ? " · locked" : ""}
      </p>
    </div>
  );
}
