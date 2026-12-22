import { describe, expect, it } from "vitest";
import { analyzePriority, scoreSignals, isPriorityScore } from "@/lib/server/inbox/priority";
import type { PriorityAnalysisInput } from "@/lib/server/inbox/priority";

/**
 * Part 4.2 — the explainable priority engine. Deterministic rules, honest
 * exclusions (urgent language never scores on its own).
 */

function input(overrides: Partial<PriorityAnalysisInput> = {}): PriorityAnalysisInput {
  return {
    messages: [],
    counterpartyEmail: "sarah@example.com",
    counterpartyName: "Sarah Chen",
    starredContactEmails: [],
    hasAttachments: false,
    ...overrides,
  };
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 86_400_000);
}

describe("analyzePriority", () => {
  it("scores a direct question to the user", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(1), isFromOwner: false, fromName: "Sarah Chen", bodyPlain: "Hi — can you get both changes to me before Wednesday? Sarah" },
        ],
      }),
    );
    expect(analysis).toContainEqual(expect.objectContaining({ kind: "direct-question" }));
    expect(scoreSignals(analysis)).toBeGreaterThanOrEqual(40);
    expect(isPriorityScore(scoreSignals(analysis))).toBe(true);
  });

  it("detects explicit deadline phrases", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(1), isFromOwner: false, fromName: "Sarah Chen", bodyPlain: "Please send the summary by Friday noon at the latest. This is a long message with many words so the direct-question rule does not fire, and there is no question mark anywhere in the body at all." },
        ],
      }),
    );
    expect(analysis).toContainEqual(expect.objectContaining({ kind: "explicit-deadline" }));
  });

  it("detects an outstanding user commitment", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(3), isFromOwner: false, fromName: "Ava", bodyPlain: "Same structure this time?" },
          { sentAt: daysAgo(2.5), isFromOwner: true, fromName: "Me", bodyPlain: "I'll send you the draft deck by Friday so you can pressure-test the numbers." },
        ],
      }),
    );
    expect(analysis).toContainEqual(expect.objectContaining({ kind: "commitment-outstanding" }));
  });

  it("flags questions the user asked that went unanswered for days", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(5), isFromOwner: true, fromName: "Me", bodyPlain: "When exactly does our renewal hit — the 1st or the 15th? I need the date." },
        ],
      }),
    );
    expect(analysis).toContainEqual(expect.objectContaining({ kind: "awaiting-reply" }));
  });

  it("detects concrete incoming requests", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(0.2), isFromOwner: false, fromName: "David", bodyPlain: "Could you complete the attached security questionnaire and return it this week? Procurement won't advance without it and the text is deliberately long enough that the short direct question rule will not match this message even though it contains no question mark" },
        ],
      }),
    );
    expect(analysis).toContainEqual(expect.objectContaining({ kind: "unanswered-request" }));
  });

  it("adds the starred-contact signal", () => {
    const analysis = analyzePriority(
      input({
        starredContactEmails: ["sarah@example.com"],
        messages: [
          { sentAt: daysAgo(1), isFromOwner: false, fromName: "Sarah Chen", bodyPlain: "Just sharing the latest update, nothing needed from you." },
        ],
      }),
    );
    expect(analysis).toContainEqual(expect.objectContaining({ kind: "starred-contact" }));
  });

  it("never prioritizes urgent language alone (spec 4.2)", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(1), isFromOwner: false, fromName: "Newsletter", bodyPlain: "URGENT!!! ACT NOW!!! This is a extremely important limited time offer that you simply must not miss, it expires soon. ASAP." },
        ],
      }),
    );
    expect(analysis).toHaveLength(0);
    expect(isPriorityScore(scoreSignals(analysis))).toBe(false);
  });

  it("does not flag a direct question the user already answered", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(2), isFromOwner: false, fromName: "Sarah", bodyPlain: "Which date works for you?" },
          { sentAt: daysAgo(1.9), isFromOwner: true, fromName: "Me", bodyPlain: "Thursday 2pm works for me." },
        ],
      }),
    );
    expect(analysis.find((signal) => signal.kind === "direct-question")).toBeUndefined();
  });

  it("keeps every signal human-readable", () => {
    const analysis = analyzePriority(
      input({
        messages: [
          { sentAt: daysAgo(1), isFromOwner: false, fromName: "Sarah Chen", bodyPlain: "Can you confirm by Friday?" },
        ],
      }),
    );
    for (const signal of analysis) {
      expect(signal.detail.length).toBeGreaterThan(10);
      expect(signal.detail).toMatch(/[A-Z]/);
    }
  });
});
