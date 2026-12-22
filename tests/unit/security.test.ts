import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  hashSessionToken,
  newSessionToken,
  randomKey,
  verifyPassword,
} from "@/lib/server/crypto";
import { rateLimit, resetRateLimits } from "@/lib/server/rate-limit";
import { extractiveSummary } from "@/lib/server/inbox/ai/engine";

/** Part 8 primitives: credentials, sessions, rate limiting, honest fallbacks. */

describe("password hashing (scrypt)", () => {
  it("round-trips a correct password", () => {
    const hash = hashPassword("preview2026");
    expect(hash).not.toContain("preview2026");
    expect(verifyPassword("preview2026", hash)).toBe(true);
  });

  it("rejects a wrong password", () => {
    const hash = hashPassword("preview2026");
    expect(verifyPassword("wrong-pass", hash)).toBe(false);
  });

  it("salts every hash", () => {
    expect(hashPassword("same")).not.toBe(hashPassword("same"));
  });
});

describe("token vault (AES-256-GCM)", () => {
  it("encrypts and decrypts round-trip", () => {
    const secret = "ya29.a0ARrdaM-provider-token";
    const cipher = encryptSecret(secret);
    expect(cipher).not.toContain(secret);
    expect(cipher.startsWith("v1.")).toBe(true);
    expect(decryptSecret(cipher)).toBe(secret);
  });

  it("returns null for tampered ciphertext", () => {
    const cipher = encryptSecret("secret-value");
    const parts = cipher.split(".");
    parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith("A") ? "B" : "A");
    expect(decryptSecret(parts.join("."))).toBeNull();
  });

  it("returns null for malformed payloads", () => {
    expect(decryptSecret("garbage")).toBeNull();
    expect(decryptSecret("v2.a.b.c")).toBeNull();
  });
});

describe("session tokens", () => {
  it("hashes deterministically and never collides with the raw token", () => {
    const token = newSessionToken();
    expect(hashSessionToken(token)).not.toBe(token);
    expect(hashSessionToken(token)).toBe(hashSessionToken(token));
  });

  it("generates unique keys", () => {
    expect(new Set([randomKey(), randomKey(), randomKey()]).size).toBe(3);
  });
});

describe("rate limiting", () => {
  it("allows up to the limit then blocks", () => {
    resetRateLimits();
    const key = "test-key";
    for (let i = 0; i < 5; i += 1) {
      expect(rateLimit(key, 5, 60_000).allowed).toBe(true);
    }
    const blocked = rateLimit(key, 5, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it("isolates keys", () => {
    resetRateLimits();
    rateLimit("a", 1, 60_000);
    expect(rateLimit("b", 1, 60_000).allowed).toBe(true);
  });
});

describe("extractive fallback", () => {
  it("only returns sentences that exist in the source", () => {
    const digest = "The board meets on Thursday and needs the revised pricing. Please confirm attendance by Friday. This line is filler text with no signal value at all whatsoever.";
    const summary = extractiveSummary(digest, "short");
    for (const line of summary.split(/(?<=[.!?])\s+/)) {
      const normalized = line.replace(/^•\s*/, "");
      expect(digest).toContain(normalized.split(" ").slice(0, 5).join(" "));
    }
  });

  it("answers honestly when there is nothing to summarize", () => {
    expect(extractiveSummary("", "requests")).toContain("Nothing to summarize");
  });
});
