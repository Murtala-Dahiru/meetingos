import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarWorkspace } from "@/components/calendar/calendar-workspace";
import type { CalendarViewMode } from "@/lib/calendar/model";
import { dayKeyInZone, parseDayKey } from "@/lib/calendar/tz";
import { getEventDetail } from "@/lib/server/calendar/queries";
import { feedWindow, getCalendarFeed, getCalendarSettings } from "@/lib/server/calendar/workspace";
import { getSessionUser } from "@/lib/server/session";
import { validateEmail } from "@/lib/validation";

export const metadata: Metadata = {
  title: "Calendar",
  description: "Your meetings and open time, across every calendar you connect.",
};

const VIEWS = ["day", "week", "month", "agenda"];

/**
 * Calendar. "event", "new" and "connect" are links from other modules and
 * from the provider's consent page; "view" and "date" keep the place.
 */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const params = await searchParams;
  const get = (key: string) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value) || null;
  };

  const now = new Date();
  const eventId = get("event");
  const date = get("date");
  // The month is nearly always known before the user's zone is. Load it right
  // away, a day wider on each side so that it covers the month in any zone.
  const likelyDay = date && parseDayKey(date) ? date : now.toISOString().slice(0, 10);
  const DAY = 86_400_000;
  const likely = feedWindow(likelyDay, "UTC");
  const [settings, event, early] = await Promise.all([
    getCalendarSettings(user.id),
    eventId ? getEventDetail(user.id, eventId, get("at"), user.email) : null,
    eventId ? null : getCalendarFeed(user, new Date(likely.start.getTime() - DAY), new Date(likely.end.getTime() + DAY)),
  ]);
  const anchor = event
    ? dayKeyInZone(new Date(event.startUtc), event.isAllDay ? event.timeZone : settings.timeZone)
    : date && parseDayKey(date)
      ? date
      : dayKeyInZone(now, settings.timeZone);
  const window = feedWindow(anchor, settings.timeZone);
  const guest = get("with");
  const view = get("view");
  const connect = get("connect");

  return (
    <CalendarWorkspace
      settings={settings}
      initialFeed={early && anchor.slice(0, 7) === likelyDay.slice(0, 7) ? early : await getCalendarFeed(user, window.start, window.end)}
      initialWindow={{ start: window.start.toISOString(), end: window.end.toISOString() }}
      initialAnchor={anchor}
      initialView={view && VIEWS.includes(view) ? (view as CalendarViewMode) : null}
      nowIso={now.toISOString()}
      openRequest={{
        event,
        missing: Boolean(eventId) && !event,
        create: get("new")
          ? {
              title: (get("title") ?? "").slice(0, 200),
              guest: guest && validateEmail(guest) === null ? guest.toLowerCase() : null,
              dayKey: date && parseDayKey(date) ? date : null,
            }
          : null,
        connect: connect ? { result: connect, provider: get("provider") } : null,
      }}
    />
  );
}
