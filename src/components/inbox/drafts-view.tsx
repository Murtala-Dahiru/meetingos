"use client";

import { CalendarClock, CircleAlert, Paperclip, PenLine } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { LocalTime } from "@/components/ui/local-time";
import type { DraftView } from "@/lib/inbox/model";

const STATE_LABEL: Partial<Record<DraftView["state"], string>> = {
  failed: "Not sent",
  unconfirmed: "Sending wasn't confirmed",
  sending: "Sending",
};

/** Drafts, scheduled messages, and messages whose sending needs attention. */
export function DraftsView({ drafts, scheduled, onOpen }: { drafts: DraftView[]; scheduled: boolean; onOpen: (draft: DraftView) => void }) {
  if (drafts.length === 0) {
    return scheduled ? (
      <EmptyState icon={CalendarClock} title="Nothing scheduled" description="Use the arrow next to Send to pick a time for a message." />
    ) : (
      <EmptyState icon={PenLine} title="No drafts" description="Messages you start are saved here automatically." />
    );
  }
  return (
    <ul className="mx-auto max-w-3xl divide-y divide-border sm:px-4 sm:py-2">
      {drafts.map((draft) => {
        const trouble = STATE_LABEL[draft.state];
        return (
          <li key={draft.id}>
            <button
              type="button"
              disabled={draft.state === "sending"}
              onClick={() => onOpen(draft)}
              className="block w-full px-4 py-3 text-left transition-colors enabled:hover:bg-surface disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60"
            >
              <span className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1 truncate text-body text-foreground">
                  {draft.to.length > 0 ? `To ${draft.to.join(", ")}` : <span className="text-subtle-foreground">No recipient</span>}
                </span>
                <LocalTime
                  iso={draft.scheduledAt ?? draft.updatedAt}
                  options={{ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }}
                  className="shrink-0 text-caption text-subtle-foreground"
                />
              </span>
              <span className="block truncate text-[13px] font-medium text-foreground/85">{draft.subject || "(no subject)"}</span>
              <span className="block truncate text-[13px] text-muted-foreground">{draft.bodyPlain.replace(/\s+/g, " ").trim().slice(0, 200) || (draft.files.length > 0 ? "No text" : "Empty")}</span>
              {draft.files.length > 0 ? (
                <span className="mt-1 flex items-center gap-1.5 text-caption text-subtle-foreground">
                  <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{draft.files.map((file) => file.fileName).join(", ")}</span>
                </span>
              ) : null}
              {trouble ? (
                <span className="mt-1 flex items-start gap-1.5 text-caption text-danger-700">
                  <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {trouble}
                    {draft.errorMessage ? `. ${draft.errorMessage}` : ""}
                  </span>
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
