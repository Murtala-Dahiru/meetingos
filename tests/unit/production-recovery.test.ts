import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { addressProved, confirmationRequired, forgetConfirmationSetting, provenAddress } from "@/lib/server/address-proof";
import { prisma } from "@/lib/server/db";
import { eventIdsWith, meetingIdsWith } from "@/lib/server/invited-to";
import { isInvited } from "@/lib/server/meetings/authorization";
import { connectToWorkspace, publishWorkspaceEvent } from "@/lib/server/meetings/workspace-bus";
import { databaseBehind } from "@/lib/server/schema-check";

/** What broke the first hosted release, and the rules for running without confirmation emails. */

const tag = randomBytes(4).toString("hex");
const address = `newcomer-${tag}@recovery.test`;
let newcomer = "";
let meeting = "";
let event = "";

beforeAll(async () => {
  const host = await prisma.user.create({ data: { email: `host-${tag}@recovery.test`, name: "Host", emailVerifiedAt: new Date() } });
  const org = await prisma.organization.create({ data: { name: "Host's", personal: true, createdById: host.id, memberships: { create: { userId: host.id, role: "owner" } } } });
  newcomer = (await prisma.user.create({ data: { email: address, name: "Newcomer" } })).id;
  event = (await prisma.calendarEvent.create({ data: { ownerUserId: host.id, orgId: org.id, title: "Private plan", startUtc: new Date(), endUtc: new Date(Date.now() + 3_600_000), timeZone: "UTC", participants: { create: { name: "Newcomer", emailAddress: address } } } })).id;
  meeting = (await prisma.meetingRecord.create({ data: { userId: host.id, organizationId: org.id, title: "Private plan", calendarEventId: event } })).id;
});
afterAll(async () => void (await prisma.user.deleteMany({ where: { email: { endsWith: `${tag}@recovery.test` } } })));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  forgetConfirmationSetting();
});

describe("an address nobody proved", () => {
  it("opens nothing that was meant for its owner, until a mailed link was opened", async () => {
    const seen = async () => [await provenAddress(address), await isInvited(meeting, address), await eventIdsWith(address), await meetingIdsWith({ id: newcomer, email: address }, { declined: true })];
    expect(await seen()).toEqual([null, false, [], []]);
    await addressProved(newcomer, "somebody-else@recovery.test");
    expect((await seen())[0]).toBeNull();
    await addressProved(newcomer, address.toUpperCase());
    expect(await seen()).toEqual([address, true, [event], [meeting]]);
  });

  it("is not vouched for when Supabase confirms by itself, or can't be asked", async () => {
    vi.stubEnv("SUPABASE_URL", "https://auth.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "key");
    const answer = (body: unknown, status = 200) => {
      forgetConfirmationSetting();
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })));
      return confirmationRequired();
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await answer({ mailer_autoconfirm: false })).toBe(true);
    expect(await answer({ mailer_autoconfirm: true })).toBe(false);
    expect(await answer({}, 500)).toBe(false);
  });
});

describe("a database without this version's migrations", () => {
  it("is noticed, and one without any migration table is a preview", async () => {
    const [table] = await prisma.$queryRaw<{ found: boolean }[]>`SELECT to_regclass('_prisma_migrations') IS NOT NULL AS found`;
    expect(await databaseBehind("20991231000000_not_there")).toBe(table!.found ? "20991231000000_not_there" : null);
    expect(await databaseBehind("")).toBeNull();
  });
});

describe("workspace news between instances", () => {
  it("leaves one server alone, and leaves encrypted where there are several", async () => {
    const sent = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", sent);
    const got: unknown[] = [];
    const leave = connectToWorkspace(meeting, { actorId: "a", deliver: (item) => got.push(item.kind), recheck: () => {}, close: () => {} });
    publishWorkspaceEvent(meeting, { kind: "access" });
    expect(sent).not.toHaveBeenCalled();

    vi.stubEnv("MULTIPLE_INSTANCES", "true");
    vi.stubEnv("SUPABASE_URL", "https://live.test");
    vi.stubEnv("SUPABASE_SECRET_KEY", "secret");
    publishWorkspaceEvent(meeting, { kind: "presence", actorId: "a", actorName: "Very Visible Name", presence: { type: "cursor", x: 1, y: 2 } });
    publishWorkspaceEvent(meeting, { kind: "presence", actorId: "a", actorName: "Very Visible Name", presence: { type: "cursor", x: 2, y: 3 } });
    await vi.waitFor(() => expect(sent).toHaveBeenCalled());
    leave();
    expect(got).toEqual(["access", "presence", "presence"]);
    // The second pointer came too soon after the first to be worth sending.
    expect(sent).toHaveBeenCalledTimes(1);
    const body = String(sent.mock.calls[0]![1].body);
    expect(body).not.toContain("Very Visible Name");
    expect(body).not.toContain(meeting);
  });
});
