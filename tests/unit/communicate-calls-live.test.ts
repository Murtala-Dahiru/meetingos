import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const media = vi.hoisted(() => ({ rooms: new Set<string>(), removed: [] as string[], up: true }));
vi.mock("@/lib/server/meetings/livekit", async (original) => ({
  ...(await original<typeof import("@/lib/server/meetings/livekit")>()),
  livekitConfigured: () => true,
  mediaUrl: () => "ws://media.test",
  mintAccessToken: async (grants: { identity: string; room: string }) => `token:${grants.room}:${grants.identity}`,
  roomClient: () => ({
    createRoom: async ({ name }: { name: string }) => {
      if (!media.up) throw new Error("unreachable");
      media.rooms.add(name);
      return {};
    },
  }),
  closeProviderRoom: async (name: string) => media.rooms.delete(name),
  removeProviderParticipant: async (_room: string, identity: string) => void media.removed.push(identity),
  openProviderRooms: async (names: string[]) => new Set(names.filter((name) => media.rooms.has(name))),
}));

import { prisma } from "@/lib/server/db";
import { awayFromCall, callIdentity, callSeatConnected, callSeatLeft, getCall, joinCall, leaveCall, mutePerson, removePerson, ringingFor, ringPerson, startCall } from "@/lib/server/communicate/calls";
import { createGroup, openDirect } from "@/lib/server/communicate/conversations";
import { settled } from "@/lib/server/communicate/events";
import { openPhoto, removePhoto, setPhoto } from "@/lib/server/communicate/photos";
import { presenceOf } from "@/lib/server/communicate/presence";
import { codeOf, listen, memoryStorage, must, person, world, type Person } from "./communicate-fixtures";

let w: Awaited<ReturnType<typeof world>>;
const seatOf = (callId: string, userId: string) => prisma.chatCallParticipant.findUniqueOrThrow({ where: { callId_userId: { callId, userId } } });
const past = (callId: string, userId: string) => prisma.chatCallParticipant.update({ where: { callId_userId: { callId, userId } }, data: { leftAt: new Date(Date.now() - 60_000) } });

beforeAll(async () => {
  listen();
  w = await world();
});

describe("being away from a call", () => {
  const start = async () => {
    const [a, b] = await Promise.all([person("Caller", w.acme.id), person("Callee", w.acme.id)]);
    const room = must(await openDirect(a, w.acme.id, b.id)).id;
    const { call } = must(await startCall(a, room, "audio"));
    must(await joinCall(b, call.id));
    return { a, b, id: call.id };
  };
  it("lets both the caller and the called come back after a reload", async () => {
    const { a, b, id } = await start();
    for (const who of [a, b]) {
      must(await awayFromCall(who, id));
      const seen = must(await getCall(who === a ? b : a, id));
      expect(seen.status).toBe("active");
      expect(seen.participants.find((row) => row.userId === who.id)).toMatchObject({ status: "joined", away: true });
      const back = must(await joinCall(who, id));
      expect(back.call.participants.find((row) => row.userId === who.id)).toMatchObject({ status: "joined", away: false });
    }
  });
  it("ends the call if nobody comes back", async () => {
    const { a, b, id } = await start();
    await callSeatLeft((await seatOf(id, a.id)).id);
    expect(must(await getCall(b, id)).status).toBe("active");
    await past(id, a.id);
    expect(must(await getCall(b, id)).status).toBe("ended");
    expect(codeOf(await joinCall(a, id))).toBe("not-found");
  });
  it("isn't open to others, and an explicit goodbye is final", async () => {
    const { a, id } = await start();
    expect(codeOf(await awayFromCall(w.dan, id))).toBe("not-found");
    expect(codeOf(await awayFromCall(w.cara, id))).toBe("not-found");
    must(await leaveCall(a, id));
    expect((await prisma.chatCall.findUniqueOrThrow({ where: { id } })).status).toBe("ended");
  });
});

describe("running a group call", () => {
  let host: Person, one: Person, two: Person, id: string;
  beforeEach(async () => {
    [host, one, two] = await Promise.all([person("Host", w.acme.id), person("One", w.acme.id), person("Two", w.acme.id)]);
    const room = must(await createGroup(host, w.acme.id, { name: "G", description: "", userIds: [one.id, two.id] })).id;
    id = must(await startCall(host, room, "audio")).call.id;
    must(await joinCall(one, id));
    media.removed.length = 0;
  });
  it("is for the host only", async () => {
    expect(must(await getCall(host, id)).host).toBe(true);
    expect(must(await getCall(one, id)).host).toBe(false);
    for (const act of [mutePerson, removePerson]) {
      expect(codeOf(await act(one, id, host.id))).toBe("forbidden");
      expect(codeOf(await act(w.dan, id, one.id))).toBe("not-found");
    }
    expect((await seatOf(id, host.id)).status).toBe("joined");
  });
  it("puts somebody out until they are rung again", async () => {
    must(await removePerson(host, id, one.id));
    const seat = await seatOf(id, one.id);
    expect(seat.status).toBe("removed");
    expect(media.removed).toContain(callIdentity(seat.id));
    expect(codeOf(await joinCall(one, id))).toBe("forbidden");
    // An access pass from before is of no use either.
    media.removed.length = 0;
    await callSeatConnected(seat.id);
    expect(media.removed).toContain(callIdentity(seat.id));
    must(await ringPerson(host, id, one.id));
    must(await joinCall(one, id));
  });
  it("stops ringing for whoever doesn't answer", async () => {
    expect((await ringingFor(two)).map((call) => call.id)).toEqual([id]);
    await prisma.chatCallParticipant.update({ where: { callId_userId: { callId: id, userId: two.id } }, data: { createdAt: new Date(Date.now() - 120_000) } });
    expect(await ringingFor(two)).toEqual([]);
    must(await getCall(host, id));
    expect((await seatOf(id, two.id)).status).toBe("missed");
    must(await joinCall(two, id));
  });
  it("rings only members of the conversation", async () => {
    expect(codeOf(await ringPerson(host, id, w.cara.id))).toBe("not-found");
    expect(codeOf(await ringPerson(host, id, w.dan.id))).toBe("not-found");
  });
});

describe("profile pictures", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  it("are seen by colleagues and nobody else", async () => {
    const storage = memoryStorage();
    const { photo } = must(await setPhoto(w.ben, png, "image/png"));
    expect(photo).toMatch(new RegExp(`^/api/communicate/people/${w.ben.id}/photo\\?v=[0-9a-f]{12}$`));
    must(await openPhoto(w.cara, w.ben.id));
    expect(must(await presenceOf(w.cara, [w.ben.id]))[0]!.photo).toBe(photo);
    for (const outsider of [w.dan, w.gina]) {
      expect(codeOf(await openPhoto(outsider, w.ben.id))).toBe("not-found");
      expect(must(await presenceOf(outsider, [w.ben.id]))).toEqual([]);
    }
    // A new one replaces the old one, also in storage.
    must(await setPhoto(w.ben, png, "image/png"));
    await settled();
    expect(storage.files.size).toBe(1);
    must(await removePhoto(w.ben));
    await settled();
    expect(storage.files.size).toBe(0);
    expect(codeOf(await openPhoto(w.cara, w.ben.id))).toBe("not-found");
    expect(must(await presenceOf(w.cara, [w.ben.id]))[0]!.photo).toBeNull();
  });
  it("have to be pictures", async () => {
    const storage = memoryStorage();
    const page = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>");
    for (const [bytes, type] of [[page, "image/png"], [page, "image/svg+xml"], [png, "image/jpeg"], [png, "text/html"], [new Uint8Array(), "image/png"], [new Uint8Array(1024 * 1024 + 1), "image/png"], [png, "constructor"]] as const) expect(codeOf(await setPhoto(w.ben, bytes, type))).toBe("invalid");
    expect(storage.files.size).toBe(0);
  });
});
