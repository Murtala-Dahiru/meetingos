"use client";

/**
 * Meeting chat panel — live messages over the LiveKit data channel with a
 * durable copy persisted server-side (history replays across reconnects).
 */

import * as React from "react";
import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "@/lib/meetings/use-meeting-engine";

export function MeetingChatPanel({
  messages,
  onSend,
  disabled,
  className,
}: {
  messages: ChatMessage[];
  onSend: (body: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = React.useState("");
  const listRef = React.useRef<HTMLDivElement | null>(null);

  // Auto-scroll on new messages (unless the user scrolled up).
  React.useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    if (nearBottom) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    onSend(body);
    setDraft("");
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col", className)}>
      <div
        ref={listRef}
        role="log"
        aria-label="Meeting chat messages"
        aria-live="polite"
        className="flex-1 space-y-3 overflow-y-auto p-4"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <MessageSquare className="size-8 opacity-40" aria-hidden="true" />
            <p className="text-sm">Messages sent here are visible to everyone in the meeting.</p>
          </div>
        ) : (
          messages.map((message) => (
            <div key={message.id} className="text-sm">
              <div className="flex items-baseline gap-2">
                <span className="font-semibold text-foreground">{message.name}</span>
                {(message.role === "host" || message.role === "cohost") ? (
                  <span className="rounded bg-brand-600/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-700">
                    {message.role === "host" ? "Host" : "Co-host"}
                  </span>
                ) : null}
                <time className="text-xs text-muted-foreground">
                  {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </time>
              </div>
              <p className="mt-0.5 break-words leading-relaxed text-foreground/90">{message.body}</p>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2 border-t p-3">
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={disabled ? "Chat unavailable" : "Send a message…"}
          aria-label="Message"
          disabled={disabled}
          maxLength={1000}
        />
        <Button type="submit" disabled={disabled || !draft.trim()}>
          Send
        </Button>
      </form>
    </div>
  );
}
