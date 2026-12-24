import { describe as suite, expect, it } from "vitest";
import type { Participant } from "livekit-client";
import { mergePeople } from "@/components/communicate/call-parts";
import type { CallView } from "@/lib/communicate/model";
import { describe } from "@/lib/meetings/use-meeting-engine";

const inRoom = (identity: string, name: string, metadata: object, isLocal = false) => describe({ identity, name, metadata: JSON.stringify(metadata), attributes: {}, isLocal, isSpeaking: false, connectionQuality: "good", getTrackPublication: () => undefined } as unknown as Participant);
const seat = (userId: string, status: string) => ({ id: `seat-${userId}`, userId, name: userId, status, away: false });

suite("people of a call", () => {
  it("are one row each, whether connected or not", () => {
    const call = { participants: [seat("ada", "joined"), seat("ben", "joined"), seat("cleo", "ringing")] } as unknown as CallView;
    const people = mergePeople(call, [inRoom("c_seat-ada", "Ada", { userId: "ada" }, true), inRoom("c_seat-ben", "Ben", { userId: "ben" })], "ada");
    expect(people.map((person) => [person.userId, person.me, person.live !== null])).toEqual([["ada", true, true], ["ben", false, true], ["cleo", false, false]]);
  });
  it("show up before the record has caught up", () => {
    expect(mergePeople({ participants: [seat("ada", "joined")] } as unknown as CallView, [inRoom("c_new", "Dee", { userId: "dee" })], "ada").map((person) => person.userId)).toEqual(["ada", "dee"]);
  });
  it("of a meeting keep their own ids", () => {
    expect(inRoom("p_123", "Guest", { role: "host" }).id).toBe("123");
    expect(inRoom("p_123", "Guest", { participantId: "456" }).id).toBe("456");
  });
});
