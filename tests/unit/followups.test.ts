import { describe, expect, it } from "vitest";
import { detectFollowUpSuggestions } from "@/lib/server/inbox/followups";

/** Part 4.4 — deterministic detection with stable dedupe keys. */

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 86_400_000);
}

describe("detectFollowUpSuggestions", () => {
  it("detects a user commitment", () => {
    const suggestions = detectFollowUpSuggestions({
      conversationId: "c1",
      subject: "Q1 review deck",
      messages: [
        { sentAt: daysAgo(4), isFromOwner: false, fromName: "Ava", bodyPlain: "Same structure this time?" },
        { sentAt: daysAgo(3.7), isFromOwner: true, fromName: "Me", bodyPlain: "I'll send you the draft deck by Friday." },
      ],
    });
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]!.title).toContain("Send what you promised");
    expect(suggestions[0]!.dueAt).toBeInstanceOf(Date);
  });

  it("detects an incoming request", () => {
    const suggestions = detectFollowUpSuggestions({
      conversationId: "c2",
      subject: "Security questionnaire",
      messages: [
        { sentAt: daysAgo(0.2), isFromOwner: false, fromName: "David", bodyPlain: "Could you complete the attached questionnaire and return it this week? This body is deliberately long so that no other detector fires here because it contains no question mark at all." },
      ],
    });
    expect(suggestions.some((item) => item.title.startsWith("Reply to David"))).toBe(true);
  });

  it("flags a silently unanswered user question", () => {
    const suggestions = detectFollowUpSuggestions({
      conversationId: "c3",
      subject: "Renewal date",
      messages: [
        { sentAt: daysAgo(5), isFromOwner: true, fromName: "Me", bodyPlain: "When does the renewal hit?" },
      ],
    });
    expect(suggestions.some((item) => item.title.includes("Follow up on your question"))).toBe(true);
  });

  it("does not suggest when the user already answered the request", () => {
    const suggestions = detectFollowUpSuggestions({
      conversationId: "c4",
      subject: "Quick ask",
      messages: [
        { sentAt: daysAgo(2), isFromOwner: false, fromName: "Ava", bodyPlain: "Could you send the file today?" },
        { sentAt: daysAgo(1.9), isFromOwner: true, fromName: "Me", bodyPlain: "Sent it just now." },
      ],
    });
    expect(suggestions).toHaveLength(0);
  });

  it("produces stable dedupe keys for identical content", () => {
    const input = {
      conversationId: "c5",
      subject: "Same",
      messages: [
        { sentAt: daysAgo(2), isFromOwner: true, fromName: "Me", bodyPlain: "I'll follow up with the numbers." },
      ],
    } as const;
    const first = detectFollowUpSuggestions({ ...input, messages: [...input.messages] });
    const second = detectFollowUpSuggestions({ ...input, messages: [...input.messages] });
    expect(first).toHaveLength(1);
    expect(first[0]!.dedupeKey).toBe(second[0]!.dedupeKey);
  });

  it("produces different dedupe keys for different commitments", () => {
    const base = { conversationId: "c6", subject: "S" };
    const a = detectFollowUpSuggestions({
      ...base,
      messages: [{ sentAt: daysAgo(2), isFromOwner: true, fromName: "Me", bodyPlain: "I'll send the deck." }],
    });
    const b = detectFollowUpSuggestions({
      ...base,
      messages: [{ sentAt: daysAgo(2), isFromOwner: true, fromName: "Me", bodyPlain: "I'll share the pricing." }],
    });
    expect(a[0]!.dedupeKey).not.toBe(b[0]!.dedupeKey);
  });
});
