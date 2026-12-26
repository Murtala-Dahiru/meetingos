import {
  AccessToken,
  DataPacket_Kind,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
  type WebhookEvent,
} from "livekit-server-sdk";
import type { RoomSignal } from "@/lib/meetings/signals";
import { prisma } from "@/lib/server/db";

/**
 * LiveKit integration — the ONLY place that touches media-provider secrets.
 *
 * The browser never sees LIVEKIT_API_KEY/SECRET. It receives a short-lived
 * token for one room and one identity that can publish media, subscribe, and
 * nothing else: no room administration, no metadata changes and no data
 * messages. Moderation, chat, reactions and raised hands all go through our
 * own endpoints, which check the database and then speak to the room as the
 * server. A client therefore cannot impersonate anyone inside a room.
 */

// Pasted values often bring a space or line break along, which breaks every signature.
const URL = (process.env.LIVEKIT_URL ?? "").trim().replace(/\/+$/, "");
const API_KEY = (process.env.LIVEKIT_API_KEY ?? "").trim();
const API_SECRET = (process.env.LIVEKIT_API_SECRET ?? "").trim();

/** Only used to connect; the media server renews it while connected. */
const TOKEN_TTL_SECONDS = 10 * 60;

export function livekitConfigured(): boolean {
  return Boolean(URL && API_KEY && API_SECRET);
}

function requireConfig(): { url: string; apiKey: string; apiSecret: string } {
  if (!livekitConfigured()) {
    throw new Error("LiveKit is not configured (LIVEKIT_URL/API_KEY/API_SECRET)");
  }
  return { url: URL, apiKey: API_KEY, apiSecret: API_SECRET };
}

let client: RoomServiceClient | null = null;
export function roomClient(): RoomServiceClient {
  const { url, apiKey, apiSecret } = requireConfig();
  // The service API is HTTP even when browsers connect over wss://.
  client ??= new RoomServiceClient(url.replace(/^ws/, "http"), apiKey, apiSecret);
  return client;
}

/** What a browser connects to. */
export function mediaUrl(): string {
  return URL.replace(/^http/, "ws");
}

export interface PublishRights {
  /** Host has not taken media away from this person. */
  canPublish: boolean;
  /** Allowed by the meeting's screen sharing policy. */
  canShareScreen: boolean;
}

export function publishSources(rights: PublishRights): TrackSource[] {
  if (!rights.canPublish) return [];
  return [
    TrackSource.CAMERA,
    TrackSource.MICROPHONE,
    ...(rights.canShareScreen ? [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] : []),
  ];
}

export interface RoomGrants extends PublishRights {
  room: string;
  identity: string;
  name: string;
  /** Read-only for the browser; written from the participant row. */
  metadata: Record<string, unknown>;
}

/** Mints a scoped, short-lived access token for one participant in one room. */
export async function mintAccessToken(grants: RoomGrants, ttlSeconds = TOKEN_TTL_SECONDS): Promise<string> {
  const { apiKey, apiSecret } = requireConfig();
  const token = new AccessToken(apiKey, apiSecret, {
    identity: grants.identity,
    name: grants.name,
    ttl: ttlSeconds,
    metadata: JSON.stringify(grants.metadata),
  });
  token.addGrant({
    room: grants.room,
    roomJoin: true,
    canSubscribe: true,
    canPublish: grants.canPublish,
    canPublishSources: publishSources(grants),
    canPublishData: false,
    canUpdateOwnMetadata: false,
    roomAdmin: false,
    roomCreate: false,
    roomList: false,
    roomRecord: false,
  });
  return token.toJwt();
}

/** LiveKit room name for a canonical meeting — stable mapping, no guessing. */
export function providerRoomIdFor(meetingRecordId: string): string {
  return `mtg_${meetingRecordId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

export const identityOf = (participantId: string) => `p_${participantId}`;
export const participantIdOf = (identity: string) => (identity.startsWith("p_") ? identity.slice(2) : null);

/** Checks the provider's signed token and body hash. Null = not from LiveKit. */
export async function receiveWebhook(body: string, authorization: string | null): Promise<WebhookEvent | null> {
  if (!authorization || !livekitConfigured()) return null;
  try {
    return await new WebhookReceiver(API_KEY, API_SECRET).receive(body, authorization);
  } catch {
    return null;
  }
}

/** Creates the provider room, or finds it, and says when it opened. */
export async function ensureProviderRoom(meetingRecordId: string): Promise<{ startedAtMs: number }> {
  const room = await roomClient().createRoom({
    name: providerRoomIdFor(meetingRecordId),
    // Long enough to survive everybody's network dropping for a moment.
    emptyTimeout: 5 * 60,
    departureTimeout: 2 * 60,
  });
  return { startedAtMs: Number(room.creationTime) * 1000 || Date.now() };
}

/** Closes a provider room and disconnects everyone. False = provider unreachable. */
export async function closeProviderRoom(providerRoomId: string): Promise<boolean> {
  try {
    await roomClient().deleteRoom(providerRoomId);
    return true;
  } catch (error) {
    // "Not found" means it is already closed.
    return /not.?found|does not exist|404/i.test(error instanceof Error ? error.message : "");
  }
}

/** The connection (sid) a person has in the room right now, if any. */
export async function currentConnection(providerRoomId: string, identity: string): Promise<string | null> {
  try {
    return (await roomClient().getParticipant(providerRoomId, identity)).sid || null;
  } catch {
    return null;
  }
}

export async function removeProviderParticipant(providerRoomId: string, identity: string): Promise<void> {
  await roomClient().removeParticipant(providerRoomId, identity);
}

/** Mutes every open microphone track of a participant. Returns how many. */
export async function muteMicrophone(providerRoomId: string, identity: string): Promise<number> {
  const participant = await roomClient().getParticipant(providerRoomId, identity);
  const open = participant.tracks.filter((track) => track.source === TrackSource.MICROPHONE && !track.muted);
  await Promise.all(open.map((track) => roomClient().mutePublishedTrack(providerRoomId, identity, track.sid, true)));
  return open.length;
}

export async function updateProviderParticipant(
  providerRoomId: string,
  identity: string,
  change: { metadata?: Record<string, unknown>; attributes?: Record<string, string>; rights?: PublishRights },
): Promise<void> {
  await roomClient().updateParticipant(providerRoomId, identity, {
    metadata: change.metadata ? JSON.stringify(change.metadata) : undefined,
    attributes: change.attributes,
    permission: change.rights
      ? {
          canSubscribe: true,
          canPublish: change.rights.canPublish,
          canPublishSources: publishSources(change.rights),
          canPublishData: false,
          canUpdateMetadata: false,
        }
      : undefined,
  });
}

/** Sends a server-authored message into the room. Clients accept no others. */
export async function sendSignal(providerRoomId: string, signal: RoomSignal, identities?: string[]): Promise<void> {
  if (!livekitConfigured()) return;
  await roomClient()
    .sendData(providerRoomId, new TextEncoder().encode(JSON.stringify(signal)), DataPacket_Kind.RELIABLE, {
      destinationIdentities: identities,
    })
    .catch(() => undefined); // The room may be empty or closed; state is durable elsewhere.
}

/** Which of these rooms the provider has open. Null = could not ask. */
export async function openProviderRooms(names: string[]): Promise<Set<string> | null> {
  if (!livekitConfigured() || names.length === 0) return null;
  try {
    const rooms = await Promise.race([
      roomClient().listRooms(names),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
    return new Set(rooms.map((room) => room.name));
  } catch {
    return null;
  }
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
