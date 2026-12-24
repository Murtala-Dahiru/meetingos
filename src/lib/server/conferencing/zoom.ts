import type { AdapterAccountContext } from "@/lib/inbox/providers/types";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { providerFetch, providerJson } from "@/lib/server/inbox/providers/http";
import type { ConferencingAdapter, MeetingDraft } from "./types";

const API = "https://api.zoom.us/v2";
const SCHEDULED = 2;
const RECURRING_NO_FIXED_TIME = 3;

const body = (draft: MeetingDraft) => ({
  topic: draft.topic.slice(0, 200),
  type: draft.repeats ? RECURRING_NO_FIXED_TIME : SCHEDULED,
  ...(draft.repeats
    ? {}
    : {
        start_time: draft.startUtc.toISOString().replace(/\.\d{3}Z$/, "Z"),
        duration: Math.max(1, Math.round((draft.endUtc.getTime() - draft.startUtc.getTime()) / 60_000)),
        timezone: draft.timeZone,
      }),
});

/** Only a Zoom address may reach guests, whatever the answer contains. */
function joinAddress(value: unknown): string {
  const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
  if (!url || url.protocol !== "https:" || !/(^|\.)(zoom\.us|zoomgov\.com|zoom\.com)$/.test(url.hostname)) {
    throw new ProviderError("rejected", "Zoom returned no usable join address");
  }
  return url.toString();
}

/**
 * Zoom meetings of the host's own account. The host's start address, which
 * would let anyone act as host, is never read or stored.
 */
export const zoomAdapter: ConferencingAdapter = {
  id: "zoom",
  async create(ctx: AdapterAccountContext, draft: MeetingDraft) {
    // Creating has no idempotency key at Zoom, so an unanswered request is
    // left to the queue instead of being repeated on the spot.
    const meeting = await providerJson<{ id?: number | string; join_url?: string }>(ctx, `${API}/users/me/meetings`, {
      method: "POST",
      json: body(draft),
      retry: false,
    });
    if (!meeting.id) throw new ProviderError("rejected", "Zoom returned no meeting");
    return { providerMeetingId: String(meeting.id), joinUrl: joinAddress(meeting.join_url) };
  },
  async update(ctx: AdapterAccountContext, id: string, draft: MeetingDraft) {
    await providerFetch(ctx, `${API}/meetings/${encodeURIComponent(id)}`, { method: "PATCH", json: body(draft) });
  },
  async remove(ctx: AdapterAccountContext, id: string) {
    try {
      // MeetingOS tells the people involved itself.
      await providerFetch(ctx, `${API}/meetings/${encodeURIComponent(id)}?schedule_for_reminder=false`, { method: "DELETE" });
    } catch (error) {
      if (!(error instanceof ProviderError && error.code === "not-found")) throw error;
    }
  },
};
