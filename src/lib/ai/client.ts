/**
 * Client-side AI types + helpers shared by the Intelligence Hub and the
 * contextual Copilot. All requests go through the authorized API routes;
 * nothing here trusts the browser with provider access.
 */

export interface CitationSource {
  ref: string;
  sourceType: string;
  sourceId: string;
  meetingRecordId?: string | null;
  label: string;
  title: string;
  dateIso: string | null;
  excerpt: string;
  url: string;
  via: "structured" | "lexical";
  meta: Record<string, unknown>;
}

export type CopilotStreamEvent =
  | { type: "conversation"; conversationId: string }
  | { type: "sources"; sources: CitationSource[] }
  | { type: "delta"; text: string }
  | { type: "done"; engine: string; durationMs: number; answer: string; messageId: string }
  | { type: "error"; code: string; message: string };

export type CopilotContextType =
  | "global"
  | "home"
  | "inbox"
  | "calendar"
  | "meetings"
  | "people"
  | "meeting";

export interface CopilotContext {
  contextType: CopilotContextType;
  contextId: string | null;
  label: string;
}

/** Derives the Copilot context from the current app pathname. */
export function contextFromPathname(pathname: string): CopilotContext {
  if (pathname.startsWith("/inbox")) return { contextType: "inbox", contextId: null, label: "Inbox" };
  if (pathname.startsWith("/calendar")) return { contextType: "calendar", contextId: null, label: "Calendar" };
  if (pathname.startsWith("/people")) return { contextType: "people", contextId: null, label: "People" };
  if (pathname.startsWith("/home")) return { contextType: "home", contextId: null, label: "Home" };
  const meetingMatch = pathname.match(/^\/meetings\/([^/]+)/);
  const joinMatch = pathname.match(/^\/meetings\/join\/([^/]+)/);
  if (joinMatch?.[1]) {
    return { contextType: "meeting", contextId: joinMatch[1], label: "the live room" };
  }
  if (meetingMatch?.[1] && meetingMatch[1] !== "join") {
    return { contextType: "meeting", contextId: meetingMatch[1], label: "this meeting" };
  }
  if (pathname.startsWith("/meetings")) return { contextType: "meetings", contextId: null, label: "Meetings" };
  return { contextType: "global", contextId: null, label: "MeetingOS" };
}

/** Streams a Copilot answer, yielding parsed SSE events. */
export async function* streamCopilot(
  input: {
    question: string;
    contextType: CopilotContextType;
    contextId: string | null;
    conversationId: string | null;
    history: { role: "user" | "assistant"; content: string }[];
  },
  signal?: AbortSignal,
): AsyncGenerator<CopilotStreamEvent, void, unknown> {
  const response = await fetch("/api/ai/copilot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });

  if (!response.ok || !response.body) {
    let message = "The Copilot could not be reached.";
    try {
      const data = await response.json();
      if (data?.message) message = data.message;
    } catch {
      /* keep default */
    }
    yield { type: "error", code: `http-${response.status}`, message };
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const line = frame.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      try {
        yield JSON.parse(line.slice(5).trim()) as CopilotStreamEvent;
      } catch {
        /* skip malformed frame */
      }
    }
  }
}

export interface SearchHit {
  sourceType: string;
  sourceId: string;
  meetingRecordId: string | null;
  title: string;
  excerpt: string;
  dateIso: string | null;
  via: "structured" | "lexical";
  url: string;
  meta: Record<string, unknown>;
}

export const SOURCE_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "meeting", label: "Meetings" },
  { value: "decision", label: "Decisions" },
  { value: "action", label: "Actions" },
  { value: "note", label: "Notes" },
  { value: "document", label: "Documents" },
  { value: "transcript", label: "Transcripts" },
  { value: "message", label: "Emails" },
  { value: "event", label: "Events" },
  { value: "contact", label: "Contacts" },
  { value: "agenda-item", label: "Agenda" },
  { value: "question", label: "Questions" },
  { value: "parking", label: "Parking lot" },
  { value: "poll", label: "Polls" },
  { value: "outcome", label: "Outcomes" },
];

export const SUGGESTED_QUESTIONS = [
  "What meetings do I have tomorrow?",
  "What decisions did we approve?",
  "Which actions are overdue?",
  "Summarize my last meeting with Northwind.",
  "Prepare me for my next meeting.",
  "What is still unresolved?",
];

export function formatDateLabel(dateIso: string | null): string | null {
  if (!dateIso) return null;
  const date = new Date(dateIso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
