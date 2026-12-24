"use client";

import * as React from "react";
import type { MeetingEngine } from "@/lib/meetings/use-meeting-engine";

export interface RoomSettings {
  waitingRoomEnabled: boolean;
  guestsAllowed: boolean;
  /** Only invited people; the shared link alone lets nobody in. */
  invitedOnly: boolean;
  screenSharePolicy: string;
  chatPolicy: string;
}

/** What the organization decided. False `guests` or true `waitingRoom` can't be changed by a host. */
export interface OrganizationRules {
  guests: boolean;
  waitingRoom: boolean;
}

export interface HostInfo {
  locked: boolean;
  waiting: { id: string; name: string; requestedAt: string; guest: boolean }[];
  settings: RoomSettings;
  organization: OrganizationRules;
}

export type HostActionFn = (action: string, extra?: Record<string, unknown>) => void;

/** The waiting room and the rules of the room, for hosts. */
export function useHostControls({ hostTick, tell }: Pick<MeetingEngine, "hostTick" | "tell">, meetingId: string, isHost: boolean): { host: HostInfo | null; act: HostActionFn } {
  const [host, setHost] = React.useState<HostInfo | null>(null);
  const load = React.useCallback(async () => {
    const response = await fetch(`/api/meetings/${meetingId}/host`, { cache: "no-store" }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as ({ ok: boolean } & HostInfo) | null;
    if (data?.ok) setHost(data);
  }, [meetingId]);
  React.useEffect(() => {
    if (!isHost) return;
    const first = window.setTimeout(() => void load(), 0);
    // The server says when something changes; this also notices who gave up waiting.
    const timer = window.setInterval(() => void load(), 20_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [hostTick, isHost, load]);

  const act = React.useCallback<HostActionFn>(
    (action, extra = {}) => {
      // Shown at once; the answer of the server puts it right if it refuses.
      setHost((current) => current && foresee(current, action, extra));
      void (async () => {
        const response = await fetch(`/api/meetings/${meetingId}/host`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...extra }),
        }).catch(() => null);
        const data = (await response?.json().catch(() => null)) as { ok: boolean; message?: string } | null;
        if (!data?.ok) tell(data?.message ?? "That didn't work. Check your connection.");
        await load();
      })();
    },
    [load, meetingId, tell],
  );
  return { host: isHost ? host : null, act };
}

function foresee(host: HostInfo, action: string, extra: Record<string, unknown>): HostInfo {
  if (action === "lock" || action === "unlock") return { ...host, locked: action === "lock" };
  if (action === "settings") return { ...host, settings: { ...host.settings, ...extra } };
  if (action === "admit-all") return { ...host, waiting: [] };
  if (action === "admit" || action === "deny") return { ...host, waiting: host.waiting.filter((person) => person.id !== extra.admissionId) };
  return host;
}
