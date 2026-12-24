import type { HomeData, HomePromises, MessagesPart, Part, PartName } from "@/lib/home/model";
import { orderMessages } from "@/lib/home/model";
import { loadActivity } from "./activity";
import { type HomeContext, type HomeViewer, homeContext } from "./context";
import { loadDay } from "./day";
import { loadFocus } from "./focus";
import { loadInsights } from "./insights";

/**
 * Home, part by part. Every part is its own promise that never rejects: the
 * page streams each one as it arrives, and a calendar that fails does not take
 * the messages with it. The page and /api/home use the same loaders.
 */

export { viewerOf, type HomeViewer } from "./context";

const LOADERS: { [K in PartName]: (context: HomeContext) => Promise<HomeData[K]> } = {
  day: loadDay,
  focus: loadFocus,
  messages: loadMessages,
  insights: loadInsights,
  activity: loadActivity,
};

async function loadMessages(context: HomeContext): Promise<MessagesPart> {
  const [chats, mail] = await Promise.all([context.chats(), context.mail()]);
  return {
    rows: orderMessages(chats, mail.rows),
    chatUnread: chats.filter((chat) => chat.unread > 0 && !chat.quiet).length,
    mailUnread: mail.unread,
    mailConnected: mail.connected,
    mailProblem: mail.problem,
  };
}

export function loadPart<K extends PartName>(name: K, context: HomeContext): Promise<Part<HomeData[K]>> {
  return LOADERS[name](context).then(
    (data) => ({ ok: true as const, data }),
    (error: unknown) => {
      console.error(`[home] ${name} did not load`, error);
      return { ok: false as const };
    },
  );
}

export function loadHome(viewer: HomeViewer, now = new Date()): { context: HomeContext; parts: HomePromises } {
  const context = homeContext(viewer, now);
  return {
    context,
    parts: {
      day: loadPart("day", context),
      focus: loadPart("focus", context),
      messages: loadPart("messages", context),
      insights: loadPart("insights", context),
      activity: loadPart("activity", context),
    },
  };
}
