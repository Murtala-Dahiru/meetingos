import { createHmac, timingSafeEqual } from "node:crypto";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { prisma } from "@/lib/server/db";

/**
 * LiveKit integration — the ONLY place that touches media-provider secrets.
 *
 * The browser never sees LIVEKIT_API_KEY/SECRET; it receives short-lived
 * signed access tokens minted here with grants scoped to one room and one
 * participant identity. Roles are resolved server-side from the database
 * (MeetingParticipant.role) — a browser-supplied role is never trusted.
 */

const URL = process.env.LIVEKIT_URL ?? "";
const API_KEY = process.env.LIVEKIT_API_KEY ?? "";
const API_SECRET = process.env.LIVEKIT_API_SECRET ?? "";

/** Token lifetime: short by default; refreshed on rejoin. */
const TOKEN_TTL_SECONDS = 2 * 60 * 60; // 2h

export function livekitConfigured(): boolean {
  return Boolean(URL && API_KEY && API_SECRET);
}

function requireConfig(): { url: string; apiKey: string; apiSecret: string } {
  if (!URL || !API_KEY || !API_SECRET) {
    throw new Error("LiveKit is not configured (LIVEKIT_URL/API_KEY/API_SECRET)");
  }
  return { url: URL, apiKey: API_KEY, apiSecret: API_SECRET };
}

export function roomClient(): RoomServiceClient {
  const { url, apiKey, apiSecret } = requireConfig();
  return new RoomServiceClient(url, apiKey, apiSecret);
}

export interface RoomGrants {
  room: string;
  identity: string;
  name: string;
  /** Determined server-side from the participant row — never from the client. */
  isHost: boolean;
  canPublish: boolean;
  canPublishData: boolean;
  canSubscribe: boolean;
  canUpdateOwnMetadata: boolean;
  metadata?: Record<string, unknown>;
}

/** Mints a scoped, short-lived access token for one participant in one room. */
export async function mintAccessToken(grants: RoomGrants, ttlSeconds = TOKEN_TTL_SECONDS): Promise<string> {
  const { apiKey, apiSecret } = requireConfig();
  const token = new AccessToken(apiKey, apiSecret, {
    identity: grants.identity,
    name: grants.name,
    ttl: ttlSeconds,
    metadata: grants.metadata ? JSON.stringify(grants.metadata) : undefined,
  });
  token.addGrant({
    room: grants.room,
    roomJoin: true,
    canPublish: grants.canPublish,
    canPublishData: grants.canPublishData,
    canSubscribe: grants.canSubscribe,
    canUpdateOwnMetadata: true,
    roomAdmin: grants.isHost,
    roomCreate: false,
    roomList: false,
    roomRecord: false,
  });
  return token.toJwt();
}

/** LiveKit room name for a canonical meeting — stable mapping, no guessing. */
export function providerRoomIdFor(meetingRecordId: string): string {
  // Deterministic, collision-resistant, opaque to callers.
  return `mtg_${meetingRecordId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/** Verifies a webhook signature (sha256 HMAC of the raw body). */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  if (!signature || !API_SECRET) return false;
  const expected = createHmac("sha256", API_SECRET).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Creates the provider room (idempotent) and returns its provider room id. */
export async function ensureProviderRoom(
  meetingRecordId: string,
  options: { emptyTimeoutSeconds?: number; maxParticipants?: number } = {},
): Promise<string> {
  const providerRoomId = providerRoomIdFor(meetingRecordId);
  const client = roomClient();
  // createRoom is idempotent on LiveKit (same name => returns existing).
  await client.createRoom({
    name: providerRoomId,
    emptyTimeout: options.emptyTimeoutSeconds ?? 60, // auto-close 60s after everyone leaves
    maxParticipants: options.maxParticipants ?? 0, // 0 = provider default limit
  });
  return providerRoomId;
}

/** Forcefully closes a provider room and disconnects everyone. */
export async function closeProviderRoom(providerRoomId: string): Promise<void> {
  try {
    await roomClient().deleteRoom(providerRoomId);
  } catch {
    // Already gone — treat as closed.
  }
}

/** Removes one participant from the provider room (host removal / kick). */
export async function removeProviderParticipant(
  providerRoomId: string,
  identity: string,
): Promise<void> {
  await roomClient().removeParticipant(providerRoomId, identity);
}

/** Server-side mute of a participant's published tracks. */
export async function muteProviderParticipant(
  providerRoomId: string,
  identity: string,
  mute: boolean,
): Promise<void> {
  await roomClient().mutePublishedTrack(providerRoomId, identity, "camera", mute).catch(() => undefined);
  await roomClient().mutePublishedTrack(providerRoomId, identity, "microphone", mute);
}

export async function listProviderRooms(): Promise<string[]> {
  const rooms = await roomClient().listRooms([]);
  return rooms.map((r) => r.name);
}

/** Writes a meeting audit event (never throws into the caller's flow). */
export async function meetingAudit(
  meetingRoomId: string | null,
  actorUserId: string | null,
  action: string,
  outcome: "success" | "denied" | "failure" = "success",
  detail: Record<string, unknown> = {},
  ip?: string,
): Promise<void> {
  await prisma.meetingAuditEvent
    .create({
      data: {
        meetingRoomId,
        actorUserId,
        action,
        outcome,
        detailJson: JSON.stringify(detail).slice(0, 4000),
        ip: ip ?? null,
      },
    })
    .catch(() => undefined);
}
