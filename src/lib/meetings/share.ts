"use client";

import { copyText } from "@/lib/copy";
import * as React from "react";
import { joinPath } from "@/lib/meetings/join";

/** The link of a meeting, to give to other people. The server says who may have it. */

export type LinkAnswer = { ok: true; url: string } | { ok: false; message: string };

export async function meetingLink(meetingId: string): Promise<LinkAnswer> {
  const response = await fetch(`/api/meetings/${meetingId}/access`, { cache: "no-store" }).catch(() => null);
  const data = (await response?.json().catch(() => null)) as { ok: boolean; path?: string; message?: string } | null;
  if (data?.ok && data.path) return { ok: true, url: `${window.location.origin}${data.path}` };
  return { ok: false, message: data?.message ?? "The link couldn't be loaded. Check your connection." };
}

/**
 * Copies a text that still has to be fetched. Safari only allows it when the
 * copying starts with the click, so it is given the promise. Returns why not.
 */
export async function copyWhenReady(text: Promise<LinkAnswer>, wording: (url: string) => string = (url) => url): Promise<string | null> {
  const blocked = "Your browser doesn't allow copying here. Copy it yourself:";
  let refusal: string | null = null;
  const ready = text.then((answer) => {
    if (answer.ok) return wording(answer.url);
    refusal = answer.message;
    throw new Error(answer.message);
  });
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": ready.then((value) => new Blob([value], { type: "text/plain" })) })]);
    } else {
      if (!(await copyText(await ready))) return `${blocked} ${await ready}`;
    }
    return null;
  } catch {
    // Browsers that take no promise still take the finished text.
    // Nobody is left without the link: if all fails, it is in the message.
    return ready.then(async (value) => ((await copyText(value)) ? null : `${blocked} ${value}`), () => refusal ?? blocked);
  }
}

/** A button's worth of copying the meeting's link. */
export function useCopyLink(meetingId: string): { copied: boolean; problem: string | null; copy: () => void } {
  const [state, setState] = React.useState<{ copied: boolean; problem: string | null }>({ copied: false, problem: null });
  const copy = React.useCallback(() => {
    void copyWhenReady(meetingLink(meetingId)).then((problem) => {
      setState({ copied: problem === null, problem });
      window.setTimeout(() => setState({ copied: false, problem: null }), 4000);
    });
  }, [meetingId]);
  return { ...state, copy };
}

/** The address a guest came by; they pass on nothing they weren't given. */
export const ownLink = (link: string) => `${window.location.origin}${joinPath({ meetingId: "", link })}`;

/* ── Who gets in ──────────────────────────────────────────────────────────── */

export type Door = "open" | "ask" | "invited";
export const DOORS: { value: Door; label: string; description: string }[] = [
  { value: "open", label: "Anyone with the link", description: "People come straight in." },
  { value: "ask", label: "Ask to join", description: "Invited people come straight in. Everyone else waits until you let them in." },
  { value: "invited", label: "Only invited people", description: "The shared link lets nobody in. Invited people without an account use their own link and wait for you." },
];
export const doorOf = (rules: { invitedOnly: boolean; waitingRoomEnabled: boolean }): Door => (rules.invitedOnly ? "invited" : rules.waitingRoomEnabled ? "ask" : "open");
export const rulesOf = (door: Door) => ({ invitedOnly: door === "invited", waitingRoomEnabled: door !== "open" });

/** An organization that always wants a waiting room leaves no open door. */
export const doorsOf = (organization: { waitingRoom: boolean }) => (organization.waitingRoom ? DOORS.filter((door) => door.value !== "open") : DOORS);

/** Who may share a screen or write in the chat. */
export const WHO = [
  { value: "everyone", label: "Everyone" },
  { value: "members", label: "Everyone except guests" },
  { value: "host-and-cohost", label: "Host and co-hosts" },
  { value: "host-only", label: "Only the host" },
];
