import { describe, expect, it } from "vitest";
import { meetingStateOf, policyAllows, publishRights } from "@/lib/server/meetings/authorization";
import { canPreview, cleanFileName, documentType, storedPath } from "@/lib/server/meetings/files";
import { cleanGuestName, decodeGuestCookie, encodeGuestCookie, newGuest } from "@/lib/server/meetings/guest-identity";
import { hubState } from "@/lib/server/meetings/hub";
import { occurrenceOf } from "@/lib/server/meetings/lifecycle";
import { identityOf, participantIdOf, publishSources } from "@/lib/server/meetings/livekit";
import { permissionsFor } from "@/lib/server/meetings/workspace-access";
import { applyActivity, applyChange, applyWithdrawal, withCounts } from "@/lib/workspace/apply";
import { canReceive, workspaceOpSchema, type WorkspaceSseEvent, type WorkspaceState } from "@/lib/workspace/protocol";
import { nextTimer, timeLeft } from "@/lib/workspace/timer";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => new TextEncoder().encode(text);

describe("guest identity", () => {
  it("survives its cookie, and nothing else does", () => {
    const guest = newGuest("Gina");
    const cookie = encodeGuestCookie(guest);
    expect(decodeGuestCookie(cookie)).toEqual(guest);
    const [key, name, signature] = cookie.split(".");
    expect(decodeGuestCookie(`g_other.${name}.${signature}`)).toBeNull();
    expect(decodeGuestCookie(`${key}.${Buffer.from("Boss").toString("base64url")}.${signature}`)).toBeNull();
    expect(decodeGuestCookie(`${key}.${name}`)).toBeNull();
    expect(decodeGuestCookie(undefined)).toBeNull();
  });

  it("cannot carry invisible or reversing characters in the name", () => {
    expect(cleanGuestName("  An\u200bna\u202e  Lee\n")).toBe("Anna Lee");
    expect(cleanGuestName("\u202e ")).toBe("Guest");
    expect(cleanGuestName("x".repeat(500))).toHaveLength(80);
  });
});

describe("room rights", () => {
  it("follow the policy and the role", () => {
    expect(["host", "cohost", "participant", "guest"].map((role) => policyAllows("host-and-cohost", role))).toEqual([true, true, false, false]);
    expect(["host", "cohost"].map((role) => policyAllows("host-only", role))).toEqual([true, false]);
    expect(policyAllows(undefined, "guest")).toBe(true);
  });

  it("limit what a browser may publish", () => {
    const guest = publishRights({ canPublish: true, role: "guest" }, { screenSharePolicy: "host-only" });
    const names = publishSources(guest);
    expect(names).toHaveLength(2);
    expect(publishSources({ canPublish: true, canShareScreen: true })).toHaveLength(4);
    expect(publishSources({ canPublish: false, canShareScreen: true })).toEqual([]);
  });

  it("map identities both ways and refuse foreign ones", () => {
    expect(participantIdOf(identityOf("abc"))).toBe("abc");
    expect(participantIdOf("EG_recorder")).toBeNull();
  });
});

describe("meeting state", () => {
  const room = (status: string) => ({ status, endedAt: null, expiresAt: null });
  it("comes from the record first, then from the room", () => {
    expect(meetingStateOf({ status: "cancelled", scheduledStartUtc: null, room: room("active") })).toBe("cancelled");
    expect(meetingStateOf({ status: "completed", scheduledStartUtc: null, room: room("active") })).toBe("ended");
    expect(meetingStateOf({ status: "scheduled", scheduledStartUtc: null, room: room("active") })).toBe("live");
    expect(meetingStateOf({ status: "scheduled", scheduledStartUtc: null, room: room("reserved") })).toBe("ready");
  });

  it("calls a meeting nobody held missed, not ended", () => {
    const now = new Date("2026-05-04T12:00:00Z");
    const row = { status: "scheduled", origin: "calendar", live: false, cancelledEvent: false };
    expect(hubState(row, new Date("2026-05-04T11:00:00Z"), now)).toBe("missed");
    expect(hubState(row, new Date("2026-05-04T13:00:00Z"), now)).toBe("upcoming");
    expect(hubState({ ...row, live: true }, new Date("2026-05-04T11:00:00Z"), now)).toBe("live");
    expect(hubState({ ...row, status: "completed" }, null, now)).toBe("ended");
  });
});

describe("occurrences of a repeating meeting", () => {
  type Event = Parameters<typeof occurrenceOf>[1];
  const event = {
    id: "e",
    title: "Weekly",
    startUtc: new Date("2026-05-04T10:00:00Z"),
    endUtc: new Date("2026-05-04T10:30:00Z"),
    allDay: false,
    timeZone: "UTC",
    recurrenceFreq: "weekly",
    recurrenceInterval: 1,
    recurrenceByDay: null,
    recurrenceUntil: null,
    recurrenceCount: null,
  } as unknown as Event;

  it("never goes back to a slot that was already held", () => {
    // Held and ended at 10:12, before the slot was over.
    const now = new Date("2026-05-04T10:12:00Z");
    const next = { scheduledStartUtc: new Date("2026-05-11T10:00:00Z"), occurrenceIndex: 2 };
    expect(occurrenceOf(next, event, [], now)?.startUtc.toISOString()).toBe("2026-05-11T10:00:00.000Z");
  });

  it("stays on the running one, and skips those nobody opened", () => {
    const first = { scheduledStartUtc: new Date("2026-05-04T10:00:00Z"), occurrenceIndex: null };
    expect(occurrenceOf(first, event, [], new Date("2026-05-04T10:12:00Z"))?.startUtc.toISOString()).toBe("2026-05-04T10:00:00.000Z");
    expect(occurrenceOf(first, event, [], new Date("2026-05-20T10:12:00Z"))?.startUtc.toISOString()).toBe("2026-05-25T10:00:00.000Z");
  });
});

describe("meeting files", () => {
  it("are judged by their content, not by their name", () => {
    expect(documentType("plan.pdf", ascii("%PDF-1.7"))?.mimeType).toBe("application/pdf");
    expect(documentType("plan.pdf", ascii("<html>"))).toBeNull();
    expect(documentType("page.html", ascii("<html>"))).toBeNull();
    expect(documentType("logo.svg", ascii("<svg>"))).toBeNull();
    expect(documentType("x.constructor", ascii("a"))).toBeNull();
    expect(documentType("PIC.PNG", bytes(0x89, 0x50, 0x4e, 0x47))?.extension).toBe("png");
    expect(documentType("binary.txt", bytes(1, 0, 2))).toBeNull();
    expect(canPreview("text/html")).toBe(false);
  });

  it("cannot leave their folder", () => {
    expect(storedPath("recordings", "../../.env")).toBeNull();
    expect(storedPath("recordings", "a/b.webm")).toBeNull();
    expect(storedPath("recordings", null)).toBeNull();
    expect(storedPath("recordings", "abc_1.webm")).toMatch(/recordings[\\/]abc_1\.webm$/);
    expect(cleanFileName("C:\\fake\\q3\u202e.pdf")).toBe("q3.pdf");
  });
});

describe("shared timer", () => {
  it("pauses, resumes, extends and runs over", () => {
    const started = nextTimer(null, { action: "start", kind: "agenda", durationMs: 60_000, agendaItemId: "a" }, 1000)!;
    expect(timeLeft(started, 31_000)).toBe(30_000);
    const paused = nextTimer(started, { action: "pause", kind: "agenda", agendaItemId: null }, 31_000)!;
    expect(timeLeft(paused, 500_000)).toBe(30_000);
    const longer = nextTimer(paused, { action: "extend", kind: "agenda", durationMs: 10_000, agendaItemId: null }, 40_000)!;
    expect(timeLeft(longer, 41_000)).toBe(40_000);
    const running = nextTimer(longer, { action: "resume", kind: "agenda", agendaItemId: null }, 100_000)!;
    expect(timeLeft(running, 110_000)).toBe(30_000);
    expect(timeLeft(running, 150_000)).toBe(-10_000);
    expect(nextTimer(running, { action: "stop", kind: "agenda", agendaItemId: null }, 0)).toBeNull();
  });
});

describe("workspace permissions", () => {
  it("give guests no internal view and no approval", () => {
    const guest = permissionsFor("guest", "guest:1", "Gina", true);
    expect(guest).toMatchObject({ canSeeInternal: false, canApproveDecisions: false, canManageActions: false, canEditAgenda: false, isFacilitator: false });
    const member = permissionsFor("participant", "u", "Max", false);
    expect(member).toMatchObject({ canSeeInternal: true, canApproveDecisions: false, isHost: false });
    expect(permissionsFor("participant", "u", "Max", true)).toMatchObject({ role: "facilitator", canApproveDecisions: true, isHost: false });
    expect(permissionsFor("organizer", "u", "Org", false)).toMatchObject({ isOrganizer: true, isHost: true, canManageDocumentAccess: true });
  });

  it("decide what the live stream may carry to whom", () => {
    const guest = { canSeeInternal: false, isHost: false, isOrganizer: false };
    const member = { ...guest, canSeeInternal: true };
    const host = { ...member, isHost: true };
    const op = (visibility?: "internal" | "hosts") => ({ kind: "op", visibility }) as WorkspaceSseEvent;
    expect([guest, member, host].map((viewer) => canReceive(op(), viewer))).toEqual([true, true, true]);
    expect([guest, member, host].map((viewer) => canReceive(op("internal"), viewer))).toEqual([false, true, true]);
    expect([guest, member, host].map((viewer) => canReceive(op("hosts"), viewer))).toEqual([false, false, true]);
    // Only those who lose sight of an item are told that it is gone.
    const gone = { kind: "withdraw", above: "internal" } as WorkspaceSseEvent;
    expect([guest, member].map((viewer) => canReceive(gone, viewer))).toEqual([true, false]);
  });

  it("does not accept an approval as an ordinary edit", () => {
    expect(workspaceOpSchema.safeParse({ type: "decision.update", decisionId: "d", patch: { status: "approved" } }).success).toBe(false);
    expect(workspaceOpSchema.safeParse({ type: "decision.update", decisionId: "d", patch: { status: "deferred" } }).success).toBe(true);
  });
});

describe("applying workspace changes in the browser", () => {
  const block = (id: string, version: number, text = "") => ({ id, version, text, position: 0, blockType: "paragraph", checked: false });
  const state = {
    workspace: { activeAgendaItemId: null, timer: null, stage: null },
    agenda: [{ id: "a", position: 0 }, { id: "b", position: 1 }],
    notes: { shared: { blocks: [block("n", 2, "new")], snapshotCount: 0 }, private: null },
    documents: [{ id: "f", agendaItemId: "a", decisionId: null, annotationCount: 0 }],
    canvas: { version: 1, templateId: "blank" },
    decisions: [],
    actions: [{ id: "x", agendaItemId: "a", decisionId: null }],
    polls: [{ id: "p", myVoteOptionId: "yes", totalVotes: 1 }],
    questions: [],
    parking: [],
    timeline: [],
    outcome: null,
  } as unknown as WorkspaceState;

  it("gives the same result when a change arrives twice", () => {
    const change = { decision: { id: "d", title: "Go" } };
    const once = applyChange(state, "decision.propose", change);
    expect(applyChange(once, "decision.propose", change).decisions).toHaveLength(1);
    const entry = { id: "t", kind: "x", actorName: "", text: "", createdAt: "" };
    expect(applyActivity(applyActivity(state, { entry }), { entry }).timeline).toHaveLength(1);
  });

  it("keeps the newer version of a note", () => {
    const after = applyChange(state, "notes.blockUpsert", { docVisibility: "shared", block: block("n", 1, "old") });
    expect(after.notes.shared.blocks[0]?.text).toBe("new");
  });

  it("keeps my own vote when someone else votes", () => {
    const after = applyChange(state, "poll.vote", { poll: { id: "p", totalVotes: 2, myVoteOptionId: null } });
    expect(after.polls[0]).toMatchObject({ totalVotes: 2, myVoteOptionId: "yes" });
  });

  it("counts only what is still visible", () => {
    expect(withCounts(state).agenda[0]).toMatchObject({ actionCount: 1, documentCount: 1 });
    expect(withCounts(applyWithdrawal(state, { list: "actions", id: "x" })).agenda[0]).toMatchObject({ actionCount: 0 });
  });
});
