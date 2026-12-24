import type { AdapterAccountContext } from "@/lib/inbox/providers/types";

/**
 * A video provider that MeetingOS creates meetings at. Google Meet and Teams
 * are not here: their links come with the calendar event.
 */
export type ConferencingProviderId = "zoom";

export interface MeetingDraft {
  topic: string;
  startUtc: Date;
  endUtc: Date;
  timeZone: string;
  /** One room for every date of a series. */
  repeats: boolean;
}

export interface ConferencingAdapter {
  readonly id: ConferencingProviderId;
  create(ctx: AdapterAccountContext, draft: MeetingDraft): Promise<{ providerMeetingId: string; joinUrl: string }>;
  update(ctx: AdapterAccountContext, providerMeetingId: string, draft: MeetingDraft): Promise<void>;
  /** Succeeds when the meeting is already gone. */
  remove(ctx: AdapterAccountContext, providerMeetingId: string): Promise<void>;
}
