import { z } from "zod";
import { CHANNEL_CATEGORIES, MAX_GROUP_MEMBERS, MAX_MESSAGE_CHARS } from "@/lib/communicate/model";

/** Input of the Communicate routes. */

const id = z.string().min(1).max(64);
const people = z.array(id).max(MAX_GROUP_MEMBERS);
const text = (max: number) => z.string().trim().max(max, `Use up to ${max} characters.`);
const level = z.enum(["everyone", "admins"]);
const moment = z.iso.datetime().nullable();

export const createSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("direct"), userId: id, organizationId: id.optional() }),
  z.object({ kind: z.literal("group"), name: text(80).default(""), description: text(500).default(""), userIds: people }),
  z.object({
    kind: z.literal("channel"),
    name: text(80),
    description: text(500).default(""),
    visibility: z.enum(["public", "restricted", "private"]),
    category: z.enum(CHANNEL_CATEGORIES).default("custom"),
    userIds: people.default([]),
    spaceId: id.nullable().optional(),
    isDefault: z.boolean().optional(),
  }),
]);

export const changeSchema = z
  .object({
    name: text(80),
    description: text(500),
    topic: text(250),
    visibility: z.enum(["public", "restricted", "private"]),
    category: z.enum(CHANNEL_CATEGORIES),
    postingPolicy: level,
    invitePolicy: level,
    isDefault: z.boolean(),
    spaceId: id.nullable(),
    archived: z.boolean(),
    imageFileId: id.nullable(),
  })
  .partial();

export const seatSchema = z.object({ notify: z.enum(["all", "mentions", "none"]), mutedUntil: moment, pinned: z.boolean(), hidden: z.boolean(), markedUnread: z.boolean() }).partial();
export const addSchema = z.object({ userIds: people.min(1), shareHistory: z.boolean().default(false) });
export const roleSchema = z.object({ role: z.enum(["admin", "member"]) });
export const sendSchema = z.object({
  clientId: z.string().min(8).max(64),
  body: z.string().max(MAX_MESSAGE_CHARS + 100, "This is too long for a message. Send the text as a file instead."),
  fileIds: z.array(id).max(20).default([]),
  replyToId: id.nullish(),
  threadRootId: id.nullish(),
  alsoInMain: z.boolean().default(false),
});
export const messageActionSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("edit"), body: z.string().max(MAX_MESSAGE_CHARS + 100) }),
  z.object({ do: z.literal("react"), emoji: z.string().min(1).max(32), on: z.boolean() }),
  z.object({ do: z.literal("pin"), on: z.boolean() }),
  z.object({ do: z.literal("resolve"), on: z.boolean() }),
  z.object({ do: z.literal("save"), on: z.boolean() }),
  z.object({ do: z.literal("follow"), on: z.boolean() }),
  z.object({ do: z.literal("read-thread"), seq: z.number().int().min(0) }),
  z.object({ do: z.literal("forward"), to: id, clientId: z.string().min(8).max(64), comment: z.string().max(2000).default("") }),
]);
export const uploadSchema = z.object({
  conversationId: id,
  fileName: z.string().min(1).max(300),
  sizeBytes: z.number().int().min(0),
  purpose: z.enum(["file", "voice", "image"]).default("file"),
  width: z.number().int().min(1).max(20_000).optional(),
  height: z.number().int().min(1).max(20_000).optional(),
  durationMs: z.number().int().min(0).max(6 * 3_600_000).optional(),
  waveform: z.array(z.number()).max(200).optional(),
});
export const callSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("start"), conversationId: id, media: z.enum(["audio", "video"]) }),
  z.object({ do: z.literal("join"), callId: id }),
  z.object({ do: z.literal("decline"), callId: id }),
  z.object({ do: z.literal("leave"), callId: id }),
  z.object({ do: z.literal("end"), callId: id }),
  z.object({ do: z.literal("away"), callId: id }),
  z.object({ do: z.literal("mute"), callId: id, userId: id }),
  z.object({ do: z.literal("remove"), callId: id, userId: id }),
  z.object({ do: z.literal("ring"), callId: id, userId: id }),
]);
export const settingsSchema = z
  .object({
    availability: z.enum(["auto", "away", "dnd", "offline"]),
    availabilityUntil: moment,
    statusEmoji: z.string().max(16),
    statusText: text(100),
    statusUntil: moment,
    shareLastActive: z.boolean(),
    readReceipts: z.boolean(),
    notifyDirect: z.boolean(),
    notifyMentions: z.boolean(),
    notifyThreads: z.boolean(),
    notifyCalls: z.boolean(),
    sound: z.boolean(),
  })
  .partial();
export const policySchema = z
  .object({
    createPublicChannels: level,
    createPrivateChannels: level,
    inviteGuests: level,
    mentionEveryone: level,
    deleteMessages: z.enum(["own", "admins"]),
    editWindowMinutes: z.number().int().min(0).max(525_600).nullable(),
    retentionDays: z.number().int().min(1).max(36_500).nullable(),
    maxFileMb: z.number().int().min(1).max(2048),
    storageQuotaMb: z.number().int().min(100).max(1_048_576),
    aiEnabled: z.boolean(),
  })
  .partial();
export const inviteSchema = z.object({ email: z.string().max(320), company: text(120).default(""), days: z.number().int().default(7), conversationId: id.optional(), spaceId: id.optional() });
export const spaceSchema = z.object({ name: text(80).min(2, "Give the space a name."), description: text(500).default(""), kind: z.enum(["client", "project", "partner", "vendor"]).default("client") });
export const spaceChangeSchema = z.object({ name: text(80).min(2, "Give the space a name."), description: text(500), archived: z.boolean() }).partial();
export const meetingSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("meet"), title: text(120).min(1, "Give the meeting a title."), startUtc: z.iso.datetime().optional(), durationMinutes: z.number().int().min(5).max(480).default(30), timeZone: z.string().max(64), agenda: z.array(z.string().trim().min(1).max(200)).max(30).default([]), callId: id.optional() }),
  z.object({ do: z.literal("recap"), meetingId: id }),
]);
export const aiSchema = z.discriminatedUnion("task", [
  z.object({ task: z.literal("summary"), conversationId: id, unread: z.boolean().default(false), threadRootId: id.optional() }),
  z.object({ task: z.literal("reply"), conversationId: id, threadRootId: id.optional(), instruction: z.string().max(500).optional() }),
  z.object({ task: z.literal("translate"), conversationId: id, messageId: id, language: z.string().min(2).max(60) }),
  z.object({ task: z.literal("meeting"), conversationId: id, threadRootId: id.optional() }),
  z.object({ task: z.literal("ask"), question: z.string().trim().min(3, "Ask a question.").max(500) }),
  z.object({ task: z.literal("follow-up"), conversationId: id, title: text(200).min(1), messageId: id.optional(), dueAt: z.iso.date().nullish() }),
]);
export const pushSchema = z.object({ endpoint: z.url().max(1000), keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }) });
