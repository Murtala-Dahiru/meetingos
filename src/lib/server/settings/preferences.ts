import { cache } from "react";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { HOME_SECTIONS, readHomeLayout, type HomeSectionId } from "@/lib/home-layout";
import {
  CONTRASTS,
  MOTIONS,
  NOTICE_CATEGORIES,
  START_PAGES,
  TEXT_SIZES,
  THEMES,
  TIME_FORMATS,
  WEEK_STARTS,
  oneOf,
  readChat,
  readDisplay,
  readMeeting,
  readNotices,
  type AccountPrefs,
  type AccountPrefsPatch,
  type NoticeCategory,
  type NoticePrefs,
} from "@/lib/settings/model";

/** An account's preferences: one row, the same on every device. */

const homeSection = z.enum(HOME_SECTIONS.map((section) => section.id) as [HomeSectionId, ...HomeSectionId[]]);
const channel = z.object({ app: z.boolean(), push: z.boolean() }).partial().strict();

export const preferencesPatch = z
  .object({
    theme: z.enum(THEMES),
    contrast: z.enum(CONTRASTS),
    textSize: z.enum(TEXT_SIZES),
    motion: z.enum(MOTIONS),
    timeFormat: z.enum(TIME_FORMATS),
    weekStart: z.enum(WEEK_STARTS),
    startPage: z.enum(START_PAGES),
    homeLayout: z.object({ order: z.array(homeSection).max(20), hidden: z.array(homeSection).max(20), needsYou: z.enum(["now", "open"]), density: z.enum(["comfortable", "compact"]), defaultView: z.enum(["overview", "focus"]) }).partial().strict(),
    meeting: z.object({ view: z.enum(["gallery", "speaker"]), hideSelf: z.boolean(), captions: z.boolean(), mic: z.boolean(), camera: z.boolean(), blur: z.boolean().nullable(), waitingRoom: z.boolean(), guests: z.boolean() }).partial().strict(),
    chat: z.object({ enterSends: z.boolean(), formatBar: z.boolean(), channelOrder: z.enum(["name", "recent"]) }).partial().strict(),
    notifications: z.object(Object.fromEntries(NOTICE_CATEGORIES.map(({ id }) => [id, channel])) as Record<NoticeCategory, typeof channel>).partial().strict(),
  })
  .partial()
  .strict();

/** The code may be running before its migration: then everything is as usual, and saving says so. */
export const noTable = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021";

type Row = Prisma.AccountPreferenceGetPayload<object>;
const view = (row: Row | null): AccountPrefs => ({
  ...readDisplay(row ?? {}),
  timeFormat: oneOf(row?.timeFormat, TIME_FORMATS, "12h"),
  weekStart: oneOf(row?.weekStart, WEEK_STARTS, "monday"),
  startPage: oneOf(row?.startPage, START_PAGES, "home"),
  homeLayout: readHomeLayout(parse(row?.homeJson)),
  meeting: readMeeting(row?.meetingJson),
  chat: readChat(row?.chatJson),
});
function parse(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? "{}");
  } catch {
    return {};
  }
}

/** `saved` is false until this account has stored anything: older browsers then hand theirs over. */
export const getPreferences = cache(async (userId: string): Promise<{ saved: boolean; preferences: AccountPrefs }> => {
  const row = await prisma.accountPreference.findUnique({ where: { userId } }).catch((error) => {
    if (noTable(error)) return null;
    throw error;
  });
  return { saved: row !== null, preferences: view(row) };
});

export async function getNoticePrefs(userId: string): Promise<NoticePrefs> {
  const row = await prisma.accountPreference.findUnique({ where: { userId }, select: { notificationsJson: true } }).catch((error) => {
    if (noTable(error)) return null;
    throw error;
  });
  return readNotices(row?.notificationsJson);
}

/** Merges a change into the row. Two windows saving at once both count. */
export async function savePreferences(userId: string, change: AccountPrefsPatch): Promise<AccountPrefs> {
  const { homeLayout, meeting, chat, notifications, ...columns } = change;
  return prisma.$transaction(async (tx) => {
    await tx.accountPreference.createMany({ data: [{ userId }], skipDuplicates: true });
    await tx.$queryRaw`SELECT 1 FROM "AccountPreference" WHERE "userId" = ${userId} FOR UPDATE`;
    const row = await tx.accountPreference.findUniqueOrThrow({ where: { userId } });
    const notices = readNotices(row.notificationsJson);
    for (const [id, one] of Object.entries(notifications ?? {})) notices[id as NoticeCategory] = { ...notices[id as NoticeCategory], ...one };
    const next = await tx.accountPreference.update({
      where: { userId },
      data: {
        ...columns,
        ...(homeLayout ? { homeJson: JSON.stringify(readHomeLayout({ ...readHomeLayout(parse(row.homeJson)), ...homeLayout })) } : {}),
        ...(meeting ? { meetingJson: JSON.stringify({ ...readMeeting(row.meetingJson), ...meeting }) } : {}),
        ...(chat ? { chatJson: JSON.stringify({ ...readChat(row.chatJson), ...chat }) } : {}),
        ...(notifications ? { notificationsJson: JSON.stringify(notices) } : {}),
      },
    });
    return view(next);
  });
}
