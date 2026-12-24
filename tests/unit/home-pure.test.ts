import { describe, expect, it } from "vitest";
import { homeClock } from "@/lib/home/clock";
import {
  type ChatRow,
  type Commitment,
  type DayPart,
  type FocusItem,
  type FocusPart,
  type HomeEvent,
  type MailRow,
  chatsThatAsk,
  groupOf,
  mailThatAsks,
  orderInsights,
  orderMessages,
  pickNext,
  pressing,
  rankFocus,
  reasonFor,
  summarize,
  timingOf,
  untilLabel,
} from "@/lib/home/model";
import { readHomeLayout, defaultHomeLayout } from "@/lib/preferences";

/** The rules of Home: what comes first, and what the page says about it. */

const NOW = Date.parse("2026-12-24T10:00:00Z");
const START = Date.parse("2026-12-24T00:00:00Z");
const END = Date.parse("2026-12-25T00:00:00Z");
const iso = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

const event = (key: string, from: number, hours: number, more: Partial<HomeEvent> = {}): HomeEvent => ({
  key, id: key, title: key, startUtc: iso(from), endUtc: iso(from + hours), isAllDay: false, days: null, href: "/calendar", joinHref: null, meetingRecordId: null,
  myRsvp: null, isOwner: true, organizerName: null, others: 1, tentative: false, over: false, ...more,
});
const commitment = (more: Partial<Commitment> = {}): Commitment => ({
  key: "meeting-action:1", source: "meeting-action", title: "Send the quote", from: "Weekly", href: "/meetings/1", dueAt: null, level: "normal", status: "accepted", group: "upcoming",
  suggested: false, needsAccept: false, completedAt: null, can: { complete: true, reschedule: true, snooze: false, reopen: false }, ...more,
});
const item = (key: string, kind: FocusItem["kind"], more: Partial<FocusItem> = {}): FocusItem => ({ key, kind, title: key, from: "", href: "/", dueAt: null, at: null, level: "normal", because: null, eventId: null, commitment: null, ...more });

describe("the next meeting", () => {
  it("is what runs or starts next, and never what is over, declined, unconfirmed or all day", () => {
    const events = [
      event("past", -3, 1),
      event("ended early", -0.5, 1, { over: true }),
      event("declined", 0.2, 1, { myRsvp: "declined" }),
      event("draft", 0.3, 1, { tentative: true }),
      event("holiday", -10, 24, { isAllDay: true }),
      event("later", 5, 1),
      event("soon", 1, 1),
    ];
    expect(pickNext(events, NOW)?.key).toBe("soon");
    expect(pickNext(events.slice(0, 5), NOW)).toBeNull();
  });

  it("is the meeting with people when time blocked for oneself overlaps it", () => {
    const block = event("focus time", -1, 4, { others: 0 });
    expect(pickNext([block, event("client", 1, 1)], NOW)?.key).toBe("client");
    expect(pickNext([block, event("client", 6, 1)], NOW)?.key).toBe("focus time");
  });

  it("turns live ten minutes before the start and not earlier", () => {
    const at = (minutes: number) => timingOf({ startUtc: new Date(NOW + minutes * 60_000).toISOString(), endUtc: iso(3) }, NOW);
    expect(at(11)).toMatchObject({ soon: false, live: false, minutes: 11 });
    expect(at(10)).toMatchObject({ soon: true, live: false });
    expect(at(-1)).toMatchObject({ soon: true, live: true, minutes: 0 });
    expect([untilLabel(5), untilLabel(60), untilLabel(135), untilLabel(1500), untilLabel(4000)]).toEqual(["in 5 min", "in 1 h", "in 2 h 15 min", "in 1 day", "in 3 days"]);
  });
});

describe("what needs the user", () => {
  it("puts deadlines before kinds, and the earlier date first when they weigh the same", () => {
    const ranked = rankFocus(
      [
        item("mail", "mail", { at: iso(-1) }),
        item("due next week", "commitment", { dueAt: iso(120) }),
        item("due today", "commitment", { dueAt: iso(6) }),
        item("approval", "approval"),
        item("overdue", "commitment", { dueAt: iso(-60) }),
        item("starts in an hour", "invitation", { dueAt: iso(1) }),
        item("invitation next month", "invitation", { dueAt: iso(600) }),
      ],
      NOW, START, END,
    ).map((entry) => entry.key);
    expect(ranked).toEqual(["starts in an hour", "overdue", "due today", "approval", "due next week", "invitation next month", "mail"]);
  });

  it("gives the same order every time and lists a record once", () => {
    const items = [item("b", "mention"), item("a", "mention"), item("b", "mention")];
    expect(rankFocus(items, NOW, START, END).map((entry) => entry.key)).toEqual(["a", "b"]);
    expect(rankFocus([...items].reverse(), NOW, START, END).map((entry) => entry.key)).toEqual(["a", "b"]);
  });

  it("never ranks what AI suggested, what others owe, or what can wait", () => {
    expect(pressing(commitment({ group: "overdue", dueAt: iso(-50) }), END)).toBe(true);
    expect(pressing(commitment({ group: "overdue", suggested: true }), END)).toBe(false);
    expect(pressing(commitment({ group: "others", dueAt: iso(-50) }), END)).toBe(false);
    expect(pressing(commitment({ group: "waiting" }), END)).toBe(false);
    expect(pressing(commitment({ dueAt: iso(20) }), END)).toBe(false);
    expect(pressing(commitment({ dueAt: iso(20), level: "high" }), END)).toBe(true);
    expect(pressing(commitment({ needsAccept: true }), END)).toBe(true);
  });

  it("groups by the day of the user", () => {
    const of = (dueAt: string | null, status = "accepted") => groupOf({ dueAt: dueAt ? new Date(dueAt) : null, status, dayStart: new Date(START), dayEnd: new Date(END) });
    expect([of("2026-12-23T23:59:00Z"), of("2026-12-24T00:00:00Z"), of("2026-12-25T00:00:00Z"), of(null), of(iso(-90), "blocked"), of(iso(-90), "completed")]).toEqual(["overdue", "today", "upcoming", "upcoming", "waiting", "completed"]);
  });

  it("says why an entry is where it is", () => {
    const clock = homeClock("UTC", false, NOW);
    const why = (entry: FocusItem) => reasonFor(entry, NOW, START, END, clock).text;
    expect(why(item("1", "commitment", { dueAt: "2026-12-23T12:00:00Z" }))).toBe("Due yesterday");
    expect(why(item("1", "commitment", { dueAt: "2026-12-20T12:00:00Z" }))).toBe("4 days overdue");
    expect(why(item("1", "commitment", { dueAt: iso(-1) }))).toBe("Was due at 09:00");
    expect(why(item("1", "assignment", { dueAt: iso(4) }))).toBe("Assigned to you, due today at 14:00");
    expect(why(item("1", "invitation", { dueAt: iso(0.5) }))).toBe("Invitation, starts in 30 min");
    expect(why(item("1", "invitation", { dueAt: iso(24) }))).toBe("Invitation, tomorrow at 10:00");
    expect(why(item("1", "mail", { because: "Asks you a question" }))).toBe("Asks you a question");
    expect(why(item("1", "mention", { because: "New reply in a thread" }))).toBe("New reply in a thread");
  });
});

describe("messages", () => {
  const chat = (id: string, more: Partial<ChatRow> = {}): ChatRow => ({ id, kind: "channel", visibility: "public", category: "general", title: id, imageUrl: null, people: [], organizationName: "Acme", asGuest: false, sender: "Ada", preview: "Hi", at: iso(-1), unread: 1, mentions: 0, quiet: false, ...more });
  const mail = (id: string, more: Partial<MailRow> = {}): MailRow => ({ id, subject: id, sender: "Bo", preview: "", at: iso(-1), unread: true, important: false, awaitsReply: false, because: null, ...more });

  it("puts people before busy channels, and read or muted ones last", () => {
    const rows = orderMessages([chat("busy", { unread: 80, at: iso(0) }), chat("muted", { quiet: true, at: iso(0) }), chat("direct", { kind: "direct", at: iso(-9) }), chat("read", { unread: 0, at: iso(0) })], [mail("important", { important: true, at: iso(-2) })]);
    expect(rows.map((row) => row.id).slice(0, 3)).toEqual(["important", "direct", "busy"]);
  });

  it("doesn't repeat what already waits among what needs the user", () => {
    const chats = [chat("mention", { mentions: 1 }), chat("muted mention", { mentions: 1, quiet: true }), chat("other")];
    const mails = [mail("asks", { important: true, awaitsReply: true, because: "Asks" }), mail("newsletter")];
    const above = [...chatsThatAsk(chats), ...mailThatAsks(mails)].map((row) => row.id);
    expect(above).toEqual(["mention", "asks"]);
    expect(orderMessages(chats, mails).map((row) => row.id).filter((id) => above.includes(id))).toEqual([]);
    expect(orderMessages(Array.from({ length: 30 }, (_, index) => chat(`c${index}`)), [])).toHaveLength(6);
  });
});

it("orders insights by what they cost to miss", () => {
  const insight = (key: string, kind: Parameters<typeof orderInsights>[0][number]["kind"]) => ({ key, kind, title: "", detail: "", at: null, href: "/", action: "", followUpKey: null });
  expect(orderInsights([insight("s", "suggestion"), insight("a", "agenda"), insight("c", "conflict"), insight("l", "late")]).map((entry) => entry.key)).toEqual(["c", "l", "a", "s"]);
});

describe("the summary", () => {
  const day = (events: HomeEvent[]): DayPart => ({ dayStartUtc: new Date(START).toISOString(), dayEndUtc: new Date(END).toISOString(), events, next: null, then: null, upcoming: [], live: [] });
  const focus = (counts: Partial<FocusPart["counts"]>, items: FocusItem[] = []): FocusPart => ({ items, commitments: [], counts: { overdue: 0, today: 0, upcoming: 0, waiting: 0, others: 0, completed: 0, ...counts } });
  const say = (input: { day: DayPart | null; focus: FocusPart | null }) => summarize({ ...input, now: NOW, time: homeClock("UTC", false, NOW).time }).map((piece) => piece.text).join("").trim();

  it("counts only what remains and what is really there", () => {
    expect(say({ day: day([event("a", 1, 1), event("b", 3, 2), event("gone", -3, 1), event("no", 2, 1, { myRsvp: "declined" })]), focus: focus({ overdue: 2, today: 1 }) })).toBe("2 events left today, until 15:00. 2 commitments are overdue and 1 due today.");
    expect(say({ day: day([event("gone", -3, 1)]), focus: focus({}) })).toBe("Your meetings for today are done. Nothing is overdue or waiting for you.");
    expect(say({ day: day([]), focus: focus({}, [item("x", "approval"), item("y", "mention")]) })).toBe("Your calendar is clear today. 1 decision needs your approval and 1 person is waiting for a reply.");
    expect(say({ day: day([]), focus: focus({}, [item("x", "booking"), item("y", "invitation")]) })).toBe("Your calendar is clear today. 1 booking needs your approval and 1 invitation needs an answer.");
  });

  it("doesn't guess about a part that didn't load", () => {
    expect(say({ day: null, focus: focus({}) })).toBe("Nothing is overdue or waiting for you.");
    expect(say({ day: day([]), focus: null })).toBe("Your calendar is clear today.");
    expect(say({ day: null, focus: null })).toBe("");
  });
});

describe("time on Home", () => {
  it("is read and written in the saved zone, whatever the browser's is", () => {
    const lagos = homeClock("Africa/Lagos", false, NOW);
    expect(lagos.time("2026-12-24T09:30:00Z")).toBe("10:30");
    expect(lagos.toInput("2026-12-24T09:30:00Z")).toBe("2026-12-24T10:30");
    expect(lagos.fromInput("2026-12-24T10:30")).toBe("2026-12-24T09:30:00.000Z");
    expect(lagos.morning(1)).toBe("2026-12-25T08:00:00.000Z");
    // Half past eleven at night in New York is already tomorrow in UTC.
    const york = homeClock("America/New_York", true, Date.parse("2026-12-25T04:30:00Z"));
    expect([york.dateLabel, york.hour, york.day("2026-12-25T04:45:00Z"), york.day("2026-12-25T06:00:00Z")]).toEqual(["Thursday, December 24", 23, "today", "tomorrow"]);
    expect(york.fromInput("not a date")).toBeNull();
  });
});

describe("the saved layout", () => {
  it("reads one from the earlier Home and ignores what no longer exists", () => {
    const layout = readHomeLayout({ order: ["attention", "briefing", "my-day"], hidden: ["briefing", "priorities", 7], defaultPriorityFilter: "overdue", defaultView: "focus" });
    expect(layout.hidden).toEqual(["summary"]);
    expect([...layout.order].sort()).toEqual([...defaultHomeLayout.order].sort());
    expect(layout).toMatchObject({ defaultView: "focus", needsYou: "now", density: "comfortable" });
    expect(readHomeLayout(undefined)).toEqual(defaultHomeLayout);
    expect(readHomeLayout("broken")).toEqual(defaultHomeLayout);
  });
});
