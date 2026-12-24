import type { MeetingJoinInfo, SeatResult } from "@/lib/meetings/use-meeting-engine";

/** Asking the server for a place in a meeting. It decides; this only words the question and sorts the answers. */

/** Where a meeting is joined: with an account by its id, by anybody with its link. */
export const joinPath = ({ meetingId, link }: { meetingId: string; link?: string }) => (link ? `/meet/${link}` : `/meetings/join/${meetingId}`);
export const isJoinPath = (pathname: string) => pathname.startsWith("/meetings/join/") || pathname.startsWith("/meet/");
/** The join page a pasted link or code leads to. */
export function pastedJoinPath(text: string): string | null {
  const link = /\/meet\/([A-Za-z0-9_-]{32})(?![A-Za-z0-9_-])/.exec(text)?.[1] ?? /^[A-Za-z0-9_-]{32}$/.exec(text.trim())?.[0];
  if (link) return joinPath({ meetingId: "", link });
  const code = /(?:\/join\/)?([A-Za-z0-9_-]{8,})\/?(?:[?#].*)?$/.exec(text.trim())?.[1];
  return code ? joinPath({ meetingId: code }) : null;
}

export type JoinAnswer =
  | { kind: "seat"; join: MeetingJoinInfo }
  | { kind: "waiting"; title: string | null }
  | { kind: "refused"; code: string; message: string }
  | { kind: "offline" };

export interface JoinRequest {
  meetingId: string;
  /** The secret of the link somebody came by. */
  link?: string;
  displayName?: string;
  passcode?: string;
}

export async function askForSeat({ meetingId, link, displayName, passcode }: JoinRequest): Promise<JoinAnswer> {
  const response = await fetch("/api/meetings/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(link ? { link } : { meetingId }), displayName: displayName?.trim() || undefined, passcode: passcode?.trim() || undefined }),
  }).catch(() => null);
  const data = (await response?.json().catch(() => null)) as {
    ok: boolean;
    code?: string;
    message?: string;
    waiting?: boolean;
    meeting: { id: string; title: string; hostName: string; startedAtMs: number };
    participant: MeetingJoinInfo["participant"];
    token: string;
    wsUrl: string;
  } | null;
  if (!data) return { kind: "offline" };
  if (data.waiting) return { kind: "waiting", title: data.meeting?.title ?? null };
  if (!data.ok) return { kind: "refused", code: data.code ?? "denied", message: data.message ?? "You can't join this meeting." };
  const { meeting, participant, token, wsUrl } = data;
  return { kind: "seat", join: { token, wsUrl, meetingId: meeting.id, title: meeting.title, hostName: meeting.hostName, startedAtMs: meeting.startedAtMs, participant } };
}

/** The same question after a lost connection, where "try again later" and "no" are different things. */
export async function askForSeatAgain(request: JoinRequest): Promise<SeatResult> {
  const answer = await askForSeat(request);
  if (answer.kind === "seat") return { join: answer.join };
  if (answer.kind === "offline") return null;
  if (answer.kind === "waiting") return { denied: "other", message: "The host has to let you in again." };
  if (["rate-limited", "media-error"].includes(answer.code)) return null;
  return { denied: answer.code === "ended" ? "ended" : answer.code === "removed" ? "removed" : "other", message: answer.message };
}
