import { describe, expect, it } from "vitest";
import { authCookie } from "@/lib/auth-cookies";
import { invitationToken, readOnboarding, stepAfter } from "@/lib/onboarding";
import { safePath, withNext } from "@/lib/safe-next";
import { confirmationUrl, safeNext } from "@/lib/server/auth-http";

describe("where to go after signing in", () => {
  it("keeps paths of this site, with their question and anchor", () => {
    expect(safePath("/invite/abc?x=1#top")).toBe("/invite/abc?x=1#top");
  });
  it.each(["https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "/\n/evil.test", "\\/evil.test", "javascript:alert(1)", "home", "", null, undefined, "/x/..//evil.test"])("refuses %j", (value) => {
    const path = safePath(value);
    // Whatever is accepted has to stay on this site when a browser follows it.
    if (path !== null) expect(new URL(path, "https://app.test").origin).toBe("https://app.test");
    expect(path === null || !path.startsWith("//")).toBe(true);
    if (value !== "/x/..//evil.test") expect(path).toBeNull();
  });
  it("falls back, and adds a path to links only when it is safe", () => {
    expect(safeNext("//evil.test")).toBe("/home");
    expect(withNext("/sign-up", "/invite/abc")).toBe("/sign-up?next=%2Finvite%2Fabc");
    expect(withNext("/verify-email?email=a", "/home")).toBe("/verify-email?email=a&next=%2Fhome");
    expect(withNext("/sign-up", "https://evil.test")).toBe("/sign-up");
  });
  it("leads the confirmation email to the invitation somebody came from, else to the setup", () => {
    const request = new Request("https://app.test/api/auth/sign-up");
    expect(new URL(confirmationUrl(request, "/invite/abc?x=1")).searchParams.get("next")).toBe("/invite/abc?x=1");
    expect(new URL(confirmationUrl(request)).searchParams.get("next")).toBe("/onboarding");
    expect(new URL(confirmationUrl(request, "//evil.test")).searchParams.get("next")).toBe("/onboarding");
  });
});

describe("keep me signed in", () => {
  const options = { path: "/", httpOnly: true, maxAge: 1000, expires: new Date() };
  it("leaves the end date alone when chosen", () => expect(authCookie(options, false)).toEqual(options));
  it("drops it when not chosen", () => expect(authCookie(options, true)).toEqual({ path: "/", httpOnly: true }));
  it("still deletes cookies", () => expect(authCookie({ path: "/", maxAge: 0 }, true)).toEqual({ path: "/", maxAge: 0 }));
});

describe("setup of an account", () => {
  it("asks nothing of accounts that never had one", () => {
    expect(readOnboarding(undefined).status).toBe("none");
    expect(readOnboarding({ status: "admin", step: "x" })).toEqual({ status: "none", step: "profile" });
  });
  it("goes on where the person was", () => {
    expect(readOnboarding({ status: "pending", step: "workspace" })).toEqual({ status: "pending", step: "workspace" });
    expect(stepAfter("workspace")).toBe("preferences");
    expect(stepAfter("preferences")).toBeNull();
  });
  it("reads the token of a pasted invitation", () => {
    const token = "a".repeat(43);
    expect(invitationToken(` https://app.test/invite/${token} `)).toBe(token);
    expect(invitationToken(`https://app.test/invite/${token}?utm=1`)).toBe(token);
    expect(invitationToken(token)).toBe(token);
    expect(invitationToken("HX4K2P")).toBeNull();
    expect(invitationToken("https://app.test/book/someone-with-a-long-name")).toBeNull();
  });
});
