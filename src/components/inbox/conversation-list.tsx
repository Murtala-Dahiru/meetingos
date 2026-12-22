"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  FileText,
  Flame,
  Inbox,
  ListChecks,
  MailOpen,
  Paperclip,
  SearchX,
  Star,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn, getInitials } from "@/lib/utils";
import {
  formatRelativeTime,
  type ConversationListItem,
  type InboxViewId,
} from "@/lib/inbox/model";
import { routes } from "@/lib/routes";

/**
 * Area C — the conversation list. Rows are compact (56px), information-dense:
 * counterparty, subject, snippet, time, provider chip, unread/star/attachment
 * indicators, priority badge, and follow-up state. Roving keyboard highlight
 * comes from the workspace (activeId); opening fetches the reader.
 */

export function ConversationList({
  items,
  activeId,
  selectedId,
  selectionMode,
  selectedIds,
  view,
  searchContext,
  hasMore,
  page,
  totalForView,
  onActivate,
  onOpen,
  onToggleStar,
  onToggleSelect,
  onLoadMore,
}: {
  items: ConversationListItem[];
  activeId: string | null;
  selectedId: string | null;
  selectionMode: boolean;
  selectedIds: Set<string>;
  view: InboxViewId;
  searchContext: string | null;
  hasMore: boolean;
  page: number;
  totalForView: number;
  onActivate: (id: string) => void;
  onOpen: (id: string) => void;
  onToggleStar: (item: ConversationListItem) => void;
  onToggleSelect: (id: string) => void;
  onLoadMore: () => void;
}) {
  const listRef = React.useRef<HTMLDivElement>(null);

  // Keep the keyboard cursor visible.
  React.useEffect(() => {
    if (!activeId) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-conversation-id="${activeId}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  if (items.length === 0) {
    return <ListEmptyState view={view} searching={Boolean(searchContext)} />;
  }

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Conversations"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    >
      {searchContext ? (
        <p className="border-b border-border bg-surface px-4 py-1.5 text-2xs text-subtle-foreground">
          {totalForView} result{totalForView === 1 ? "" : "s"} for “{searchContext}”
        </p>
      ) : null}
      <ul className="divide-y divide-border/70">
        {items.map((item) => (
          <ConversationRow
            key={item.id}
            item={item}
            isActive={activeId === item.id}
            isOpen={selectedId === item.id}
            selectionMode={selectionMode}
            isSelected={selectedIds.has(item.id)}
            onActivate={onActivate}
            onOpen={onOpen}
            onToggleStar={onToggleStar}
            onToggleSelect={onToggleSelect}
          />
        ))}
      </ul>
      {hasMore ? (
        <div className="flex items-center justify-center border-t border-border px-4 py-3">
          <Button variant="outline" size="sm" onClick={onLoadMore}>
            Load more
            <span className="text-2xs text-subtle-foreground">
              {Math.min(page * 40, totalForView)} of {totalForView}
            </span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ConversationRow({
  item,
  isActive,
  isOpen,
  selectionMode,
  isSelected,
  onActivate,
  onOpen,
  onToggleStar,
  onToggleSelect,
}: {
  item: ConversationListItem;
  isActive: boolean;
  isOpen: boolean;
  selectionMode: boolean;
  isSelected: boolean;
  onActivate: (id: string) => void;
  onOpen: (id: string) => void;
  onToggleStar: (item: ConversationListItem) => void;
  onToggleSelect: (id: string) => void;
}) {
  return (
    <li data-conversation-id={item.id}>
      <div
        role="option"
        aria-selected={isOpen}
        tabIndex={isActive ? 0 : -1}
        onMouseEnter={() => onActivate(item.id)}
        onClick={() => (selectionMode ? onToggleSelect(item.id) : onOpen(item.id))}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !selectionMode) onOpen(item.id);
        }}
        className={cn(
          "group relative flex cursor-pointer items-start gap-3 px-3 py-2.5 outline-none transition-colors sm:px-4",
          isOpen
            ? "bg-brand-50/70"
            : isActive
              ? "bg-surface"
              : "hover:bg-surface/70",
          isActive && "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/50",
        )}
      >
        {isOpen ? <span className="absolute inset-y-0 left-0 w-0.5 bg-brand-600" aria-hidden="true" /> : null}

        {selectionMode ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={isSelected}
            aria-label={`Select conversation with ${item.senderName}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelect(item.id);
            }}
            className={cn(
              "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
              isSelected ? "border-brand-600 bg-brand-600 text-white" : "border-border-strong bg-background hover:border-brand-400",
            )}
          >
            {isSelected ? <CheckCircle2 className="size-3" aria-hidden="true" /> : null}
          </button>
        ) : null}

        <span
          aria-hidden="true"
          className={cn(
            "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
            item.isRead ? "bg-surface-strong text-muted-foreground" : "bg-brand-100 text-brand-700",
          )}
        >
          {getInitials(item.senderName) || "?"}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <p className={cn("truncate text-[13px]", item.isRead ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>
              {item.senderName}
            </p>
            {item.folder === "sent" ? (
              <span className="shrink-0 text-2xs text-subtle-foreground">To:</span>
            ) : null}
            <span className="ml-auto shrink-0 text-2xs tabular-nums text-subtle-foreground">
              {formatRelativeTime(item.lastMessageAt)}
            </span>
          </div>
          <p className={cn("truncate text-[13px]", item.isRead ? "text-muted-foreground" : "font-medium text-foreground")}>
            {item.subject || "(no subject)"}
          </p>
          <p className="truncate text-xs text-subtle-foreground">{item.snippet}</p>

          <div className="mt-1 flex h-4 items-center gap-1.5">
            {!item.isRead ? (
              <span className="size-1.5 shrink-0 rounded-full bg-brand-600" aria-label="Unread" />
            ) : null}
            {item.isPriority && item.priorityOverride !== "mute" ? (
              <span
                title={item.priorityReasons.map((reason) => reason.detail).join(" · ")}
                className="inline-flex items-center gap-1 rounded-full bg-warning-50 px-1.5 py-px text-[10px] font-semibold text-warning-700"
              >
                <Flame className="size-2.5" aria-hidden="true" />
                Priority
              </span>
            ) : null}
            {item.priorityOverride === "boost" ? (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-brand-50 px-1.5 py-px text-[10px] font-semibold text-brand-700">
                <ArrowUpRight className="size-2.5" aria-hidden="true" />
                Pinned
              </span>
            ) : null}
            {item.hasAttachments ? (
              <Paperclip className="size-3 shrink-0 text-subtle-foreground" aria-label="Has attachments" />
            ) : null}
            {item.openFollowUps > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-success-700" title="Confirmed follow-up">
                <ListChecks className="size-3" aria-hidden="true" />
                {item.openFollowUps}
              </span>
            ) : item.suggestedFollowUps > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-[10px] text-subtle-foreground" title="Suggested follow-up — needs your confirmation">
                <ListChecks className="size-3" aria-hidden="true" />
                {item.suggestedFollowUps}
              </span>
            ) : null}
            {item.messageCount > 1 ? (
              <span className="shrink-0 text-[10px] font-medium text-subtle-foreground">{item.messageCount}</span>
            ) : null}
            <span className="ml-auto flex items-center gap-1">
              {item.isArchived ? (
                <span className="text-[10px] text-subtle-foreground">archived</span>
              ) : null}
              <button
                type="button"
                aria-label={item.isStarred ? "Remove star" : "Add star"}
                aria-pressed={item.isStarred}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleStar(item);
                }}
                className={cn(
                  "rounded p-0.5 transition-colors",
                  item.isStarred
                    ? "text-warning-600"
                    : "text-subtle-foreground/0 group-hover:text-subtle-foreground hover:!text-warning-600 focus-visible:!text-warning-600",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                )}
              >
                <Star className={cn("size-3.5", item.isStarred && "fill-current")} aria-hidden="true" />
              </button>
            </span>
          </div>
        </div>
      </div>
    </li>
  );
}

function ListEmptyState({ view, searching }: { view: InboxViewId; searching: boolean }) {
  if (searching) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
        <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground">
          <SearchX className="size-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">No conversations match</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Try a different term, or clear the filters — search covers senders, subjects, and message bodies.
          </p>
        </div>
      </div>
    );
  }

  const emptyCopy: Partial<Record<InboxViewId, { title: string; body: string }>> = {
    all: { title: "Inbox zero", body: "Nothing needs your attention. New conversations appear the moment they sync." },
    priority: { title: "Nothing prioritized right now", body: "Priority appears when a thread carries a direct question, a deadline, or an open commitment." },
    unread: { title: "All read", body: "You've seen every conversation. Nice." },
    starred: { title: "No starred conversations", body: "Star a conversation to keep it close — starred threads survive archive purges." },
    sent: { title: "Nothing sent yet", body: "Your outgoing messages will collect here." },
    snoozed: { title: "Nothing snoozed", body: "Snooze a conversation and it resurfaces exactly when you choose." },
    archived: { title: "Archive is empty", body: "Archived conversations stay searchable and one click from restored." },
  };
  const copy = emptyCopy[view] ?? { title: "Nothing here yet", body: "This view fills up as your mailbox syncs." };

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground">
        {view === "unread" ? <MailOpen className="size-5" aria-hidden="true" /> : <Inbox className="size-5" aria-hidden="true" />}
      </span>
      <div>
        <p className="text-sm font-medium text-foreground">{copy.title}</p>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">{copy.body}</p>
      </div>
      {view === "sent" ? (
        <Link href={routes.app.inbox} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
          <FileText className="size-3.5" aria-hidden="true" />
          Back to inbox
        </Link>
      ) : null}
    </div>
  );
}
