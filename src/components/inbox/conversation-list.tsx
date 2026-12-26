"use client";

import * as React from "react";
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  Check,
  Flag,
  Inbox,
  ListChecks,
  Mail,
  MailOpen,
  Paperclip,
  SearchX,
  Sparkles,
  Star,
} from "lucide-react";
import { Highlight, RelativeTime } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { ConversationListItem, InboxViewId } from "@/lib/inbox/model";

/**
 * Conversation rows. Each row is a real link, so it opens in a new tab and
 * works with assistive technology; j/k move focus between the links.
 */

export interface RowActions {
  onOpen: (id: string) => void;
  onStar: (item: ConversationListItem) => void;
  onRead: (item: ConversationListItem) => void;
  onArchive: (item: ConversationListItem) => void;
  onToggleSelect: (id: string, range: boolean) => void;
}

export function ConversationList({
  items,
  openId,
  selectedIds,
  selecting,
  view,
  searchTerms,
  filtered,
  accountName,
  hrefFor,
  total,
  hasMore,
  loadingMore,
  onLoadMore,
  onClearFilters,
  onSearchMailbox,
  onFocusRow,
  actions,
}: {
  items: ConversationListItem[];
  openId: string | null;
  selectedIds: ReadonlySet<string>;
  selecting: boolean;
  view: InboxViewId;
  searchTerms: string[];
  /** A search or filter narrows the list. */
  filtered: boolean;
  /** Which mailbox a row belongs to; null when there is only one to see. */
  accountName: ((accountId: string) => string) | null;
  hrefFor: (id: string) => string;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onClearFilters: () => void;
  /** Looks for older mail at the provider. Null when nothing is searched for. */
  onSearchMailbox: (() => Promise<void>) | null;
  onFocusRow: (id: string) => void;
  actions: RowActions;
}) {
  const [searching, setSearching] = React.useState(false);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {filtered ? (
        <div className="flex h-9 items-center justify-between border-b border-border pl-4 pr-2 text-caption text-muted-foreground">
          <span role="status">
            {total.toLocaleString("en-US")} result{total === 1 ? "" : "s"}
            {view === "all" ? " in all mail" : ""}
          </span>
          <Button variant="ghost" size="xs" onClick={onClearFilters}>
            Clear
          </Button>
        </div>
      ) : null}

      {items.length === 0 ? (
        <ListEmpty view={view} filtered={filtered} />
      ) : (
        <ul aria-label="Conversations">
          {items.map((item) => (
            <Row
              key={item.id}
              item={item}
              isOpen={openId === item.id}
              isSelected={selectedIds.has(item.id)}
              selecting={selecting}
              searchTerms={searchTerms}
              account={accountName?.(item.accountId) ?? null}
              href={hrefFor(item.id)}
              onFocusRow={onFocusRow}
              actions={actions}
            />
          ))}
        </ul>
      )}

      {hasMore ? (
        <div className="p-3 text-center">
          <Button variant="outline" size="sm" loading={loadingMore} onClick={onLoadMore}>
            Load more
          </Button>
          <p className="mt-1.5 text-caption text-subtle-foreground">
            {items.length} of {total.toLocaleString("en-US")}
          </p>
        </div>
      ) : null}

      {onSearchMailbox && !hasMore ? (
        <div className="p-3 text-center">
          <Button
            variant="outline"
            size="sm"
            loading={searching}
            onClick={() => {
              setSearching(true);
              void onSearchMailbox().finally(() => setSearching(false));
            }}
          >
            Look for older mail
          </Button>
          <p className="mt-1.5 text-caption text-subtle-foreground">Searches your whole mailbox at the provider.</p>
        </div>
      ) : null}
    </div>
  );
}

function Row({
  item,
  isOpen,
  isSelected,
  selecting,
  searchTerms,
  account,
  href,
  onFocusRow,
  actions,
}: {
  item: ConversationListItem;
  isOpen: boolean;
  isSelected: boolean;
  selecting: boolean;
  searchTerms: string[];
  account: string | null;
  href: string;
  onFocusRow: (id: string) => void;
  actions: RowActions;
}) {
  const unread = !item.isRead;
  const followUps = item.openFollowUps || item.suggestedFollowUps;
  return (
    <li
      className={cn(
        "group relative border-b border-border transition-colors",
        isSelected || isOpen ? "bg-brand-50" : "hover:bg-surface has-[a:focus-visible]:bg-surface",
      )}
    >
      {/* Reading position */}
      {isOpen ? <span className="absolute inset-y-0 left-0 w-0.5 bg-brand-600" aria-hidden="true" /> : null}

      <button
        type="button"
        role="checkbox"
        aria-checked={isSelected}
        aria-label={`Select ${item.subject || "conversation"} from ${item.senderName}`}
        onClick={(event) => actions.onToggleSelect(item.id, event.shiftKey)}
        className={cn(
          "absolute left-0 top-0 z-10 flex h-11 w-9 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60",
          !selecting && "max-md:hidden",
        )}
      >
        <span
          className={cn(
            "size-4 items-center justify-center rounded-[5px] border",
            isSelected ? "flex border-brand-600 bg-brand-600 text-white" : "border-border-strong bg-background",
            !isSelected && (selecting ? "flex" : "hidden group-hover:flex [button:focus-visible>&]:flex"),
          )}
        >
          {isSelected ? <Check className="size-3" strokeWidth={3} aria-hidden="true" /> : null}
        </span>
        {unread && !isSelected && !selecting ? (
          <span className="size-2 rounded-full bg-brand-600 group-hover:hidden [button:focus-visible>&]:hidden" aria-hidden="true" />
        ) : null}
      </button>
      {unread && !selecting ? (
        <span className="absolute left-3.5 top-[18px] size-2 rounded-full bg-brand-600 md:hidden" aria-hidden="true" />
      ) : null}

      <div className="py-2.5 pl-9 pr-3">
        <div className="flex items-baseline gap-2">
          <a
            href={href}
            data-conversation={item.id}
            aria-current={isOpen ? "true" : undefined}
            onFocus={() => onFocusRow(item.id)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              if (selecting) actions.onToggleSelect(item.id, event.shiftKey);
              else actions.onOpen(item.id);
            }}
            className={cn(
              "min-w-0 truncate text-body outline-none after:absolute after:inset-0",
              "focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand-500/60",
              unread ? "font-semibold text-foreground" : "text-foreground",
            )}
          >
            {unread ? <span className="sr-only">Unread, </span> : null}
            {item.folder === "sent" ? <span className="font-normal text-muted-foreground">To </span> : null}
            <Highlight text={item.senderName || item.senderEmail} terms={searchTerms} />
          </a>
          {item.messageCount > 1 ? (
            <span className="shrink-0 text-caption tabular-nums text-subtle-foreground">
              {item.messageCount}
              <span className="sr-only"> messages</span>
            </span>
          ) : null}
          <RelativeTime
            iso={item.lastMessageAt}
            className={cn(
              "ml-auto shrink-0 text-caption transition-opacity md:group-hover:opacity-0",
              unread ? "font-medium text-foreground" : "text-subtle-foreground",
            )}
          />
        </div>

        <div className="flex items-baseline gap-2">
          <p className={cn("min-w-0 flex-1 truncate text-[13px] leading-5", unread ? "font-medium text-foreground" : "text-foreground/85")}>
            <Highlight text={item.subject || "(no subject)"} terms={searchTerms} />
          </p>
          {account ? <span className="max-w-32 shrink-0 truncate text-caption text-subtle-foreground" title={account}>{account}</span> : null}
        </div>

        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[13px] leading-5 text-muted-foreground">
            {item.match ? (
              <>
                {item.match.source === "attachment" ? <Paperclip className="mr-1 inline size-3" aria-label="Attachment:" /> : null}
                <Highlight text={item.match.text} terms={searchTerms} />
              </>
            ) : (
              <Highlight text={item.snippet} terms={searchTerms} />
            )}
          </p>
          <span className="flex shrink-0 items-center gap-1.5 text-subtle-foreground [&_svg]:size-3.5">
            {item.snoozedUntil ? <AlarmClock aria-label="Snoozed" /> : null}
            {item.isArchived ? <Archive aria-label="Archived" /> : null}
            {item.hasSummary ? <Sparkles className="text-brand-600" aria-label="Summary ready" /> : null}
            {item.hasAttachments ? <Paperclip aria-label="Has attachments" /> : null}
            {followUps > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-caption tabular-nums">
                <ListChecks aria-label={item.openFollowUps ? "Follow-ups:" : "Suggested follow-ups:"} />
                {followUps}
              </span>
            ) : null}
            {item.isPriority ? <Flag className="text-warning-600" aria-label="Priority" /> : null}
            {item.isStarred ? <Star className="fill-current text-warning-600" aria-label="Starred" /> : null}
          </span>
        </div>
      </div>

      {/* Quick actions for pointer users; the same actions exist as shortcuts and in the reader. */}
      <div className="absolute right-2 top-1.5 z-10 hidden items-center rounded-lg bg-inherit md:group-hover:flex">
        <RowButton label={item.isStarred ? "Remove star" : "Star"} onClick={() => actions.onStar(item)}>
          <Star className={cn(item.isStarred && "fill-current text-warning-600")} aria-hidden="true" />
        </RowButton>
        <RowButton label={unread ? "Mark as read" : "Mark as unread"} onClick={() => actions.onRead(item)}>
          {unread ? <MailOpen aria-hidden="true" /> : <Mail aria-hidden="true" />}
        </RowButton>
        <RowButton label={item.isArchived ? "Move to inbox" : "Archive"} onClick={() => actions.onArchive(item)}>
          {item.isArchived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
        </RowButton>
      </div>
    </li>
  );
}

function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button variant="ghost" size="icon-xs" tabIndex={-1} aria-label={label} title={label} onClick={onClick}>
      {children}
    </Button>
  );
}

const EMPTY: Partial<Record<InboxViewId, [title: string, description: string]>> = {
  all: ["You're all caught up", "New conversations appear here as they arrive."],
  priority: ["Nothing urgent", "Conversations with a direct question, a deadline or an open request show up here."],
  unread: ["Nothing unread", "You've opened every conversation."],
  starred: ["No starred conversations", "Star a conversation to find it here later."],
  sent: ["No sent messages", "Conversations you've written in show up here."],
  snoozed: ["Nothing snoozed", "Snoozed conversations wait here and return to the inbox at the time you pick."],
  archived: ["Nothing archived", "Archived conversations stay here and remain searchable."],
};

function ListEmpty({ view, filtered }: { view: InboxViewId; filtered: boolean }) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchX}
        title="No matches"
        description="Check the spelling or use fewer words. Search covers people, subjects, messages and attachment names."
      />
    );
  }
  const [title, description] = EMPTY[view] ?? EMPTY.all!;
  return <EmptyState icon={Inbox} title={title} description={description} />;
}
