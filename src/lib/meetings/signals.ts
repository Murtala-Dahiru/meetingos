/**
 * Messages the server sends into a live room. Browsers have no right to send
 * data themselves, so everything of this shape was checked and written by the
 * server (see src/lib/server/meetings/livekit.ts).
 */

export interface ChatMessageView {
  id: string;
  body: string;
  seq: number;
  createdAt: string;
  participant: { id: string; name: string; role: string };
  /** A file of this meeting that was sent with it. */
  document?: { id: string; name: string; url: string; mimeType: string };
  /** Echo of the sender's own id for the message, to replace its pending copy. */
  clientId?: string;
}

export type RoomSignal =
  | { kind: "chat"; message: ChatMessageView }
  | { kind: "reaction"; id: string; emoji: string; from: string; name: string }
  | { kind: "muted"; by: string }
  | { kind: "ask-unmute"; by: string }
  | { kind: "recording"; active: boolean; by: string }
  /** A host stopped this person's screen share. */
  | { kind: "share-stopped"; by: string }
  | { kind: "transcript"; active: boolean; by: string }
  /** What somebody says, as text. The same id is sent again while the sentence grows. */
  | { kind: "caption"; id: string; from: string; name: string; text: string; final: boolean }
  | { kind: "waiting" }
  | { kind: "policy" };

export const REACTIONS = ["👍", "👏", "❤️", "😂", "😮", "🎉"] as const;

/** Set by the server on a participant, so people who join later see it. */
export const HAND_ATTRIBUTE = "handRaisedAt";
