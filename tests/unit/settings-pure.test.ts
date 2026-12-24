import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canOpen, findPage, groupsFor, searchSettings, SETTINGS } from "@/lib/settings/catalog";
import { DEFAULT_DISPLAY, DEFAULT_MEETING, NOTICE_CATEGORIES, parseDomains, readDisplay, readMeeting, readNotices } from "@/lib/settings/model";
import { deviceLabel } from "@/lib/server/settings/device";

const pages = SETTINGS.flatMap((group) => group.pages);
const root = path.join(process.cwd(), "src");
const everyone = { admin: true, personal: false };

describe("the catalogue", () => {
  it("has a route for every page and a page for every route", () => {
    const folder = path.join(root, "app/(app)/settings");
    for (const page of pages) expect(existsSync(path.join(folder, page.id, "page.tsx")), page.id).toBe(true);
    const routes = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    // Scheduling only passes old links on.
    expect(routes.filter((name) => name !== "scheduling" && !findPage(name))).toEqual([]);
    expect(new Set(pages.map((page) => page.id)).size).toBe(pages.length);
  });

  it("leads to an anchor that exists in the code of the page", () => {
    const parts = readdirSync(path.join(root, "components/settings")).map((name) => readFileSync(path.join(root, "components/settings", name), "utf8"));
    for (const page of pages) {
      const source = [readFileSync(path.join(root, "app/(app)/settings", page.id, "page.tsx"), "utf8"), ...parts].join("\n");
      for (const setting of page.settings) expect(source.includes(`id="${setting.id}"`), `${page.id}#${setting.id}`).toBe(true);
    }
  });
});

describe("search", () => {
  const first = (query: string, standing = everyone) => searchSettings(query, standing)[0]?.href;
  it.each([
    ["password", "/settings/security#password"],
    ["dark mode", "/settings/appearance#theme"],
    ["2fa", "/settings/security#two-step"],
    ["timezone", "/settings/region#time-zone"],
    ["quiet hours", "/settings/notifications#quiet-hours"],
    ["read receipts", "/settings/communicate#read-receipts"],
    ["webcam", "/settings/devices#devices"],
    ["invoice", "/settings/billing#plan"],
  ])("%s", (query, href) => expect(first(query)).toBe(href));
  it("finds nothing for nonsense or nothing", () => {
    expect(searchSettings("zzqx", everyone)).toEqual([]);
    expect(searchSettings("  ", everyone)).toEqual([]);
  });
  it("needs every word to fit", () => expect(searchSettings("password zebra", everyone)).toEqual([]));
  it("never shows what somebody can't open", () => {
    const member = { admin: false, personal: false };
    expect(searchSettings("audit log", member).some((hit) => hit.href.startsWith("/settings/activity"))).toBe(false);
    expect(searchSettings("audit log", everyone)[0]!.href).toBe("/settings/activity#activity");
    expect(groupsFor(member).flatMap((group) => group.pages).map((page) => page.id)).not.toContain("policies");
    expect(searchSettings("suspended members", member).map((hit) => hit.href)).not.toContain("/settings/members#suspended");
    expect(searchSettings("suspended members", everyone)[0]!.href).toBe("/settings/members#suspended");
    expect(canOpen(findPage("members")!, { admin: true, personal: true })).toBe(false);
  });
});

describe("stored values", () => {
  it("survive damage", () => {
    expect(readDisplay("{broken")).toEqual(DEFAULT_DISPLAY);
    expect(readDisplay({ theme: "neon", contrast: "more" })).toEqual({ ...DEFAULT_DISPLAY, contrast: "more" });
    expect(readMeeting('{"mic":"yes","camera":false}')).toEqual({ ...DEFAULT_MEETING, camera: false });
    expect(readNotices(null)).toEqual(Object.fromEntries(NOTICE_CATEGORIES.map(({ id }) => [id, { app: true, push: true }])));
  });
  it("tell domains from other text", () => {
    expect(parseDomains("Example.com, @example.org example.com")).toEqual({ domains: ["example.com", "example.org"], wrong: [] });
    expect(parseDomains("localhost ex_ample.com").wrong).toEqual(["localhost", "ex_ample.com"]);
  });
  it("name devices without guessing", () => {
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36")).toMatch(/Chrome.*Windows/);
    expect(deviceLabel(null)).toMatch(/unknown/i);
  });
});
