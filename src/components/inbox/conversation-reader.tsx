"use client";

import * as React from "react";
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Download,
  Flag,
  FlagOff,
  Forward,
  Mail,
  MailQuestion,
  MoreHorizontal,
  Reply,
  ReplyAll,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { MessageBody } from "@/components/inbox/message-body";
import { SampleTag, shortDateTime, timePresets } from "@/components/inbox/shared";
import { PersonTrigger } from "@/components/people/person-popover";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Kbd } from "@/components/ui/kbd";
import { LocalTime } from "@/components/ui/local-time";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatBytes, type ComposeKind, type ConversationDetail, type MailLabel, type MessageView } from "@/lib/inbox/model";

export interface ReaderActions {
  onBack: () => void;
  onStar: () => void;
  onUnread: () => void;
  onArchive: () => void;
  onLabel: (labelId: string, on: boolean) => void;
  onSnooze: (untilIso: string | null) => void;
  onPriority: (override: "boost" | "mute" | null) => void;
  onDelete: () => void;
  onCompose: (kind: Exclude<ComposeKind, "to">, messageId?: string) => void;
  onTogglePanel: () => void;
}

export function ConversationReader({
  conversation,
  labels,
  missing,
  panelOpen,
  actions,
}: {
  conversation: ConversationDetail | null;
  labels: MailLabel[];
  /** A conversation was requested but isn't available to this user. */
  missing: boolean;
  panelOpen: boolean;
  actions: ReaderActions;
}) {
  if (!conversation) {
    return (
      <div className="flex flex-1 items-center justify-center">
        {missing ? (
          <EmptyState
            icon={MailQuestion}
            title="This conversation isn't available"
            description="It may have been deleted or moved, or its account was disconnected."
            actions={
              <Button variant="outline" size="sm" onClick={actions.onBack}>
                Back to the list
              </Button>
            }
          />
        ) : (
          <div className="text-center">
            <p className="text-body text-muted-foreground">Select a conversation to read it</p>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-caption text-subtle-foreground">
              <Kbd>J</Kbd>
              <Kbd>K</Kbd> to move, <Kbd>Enter</Kbd> to open, <Kbd>?</Kbd> for all shortcuts
            </p>
          </div>
        )}
      </div>
    );
  }
  return <Reader conversation={conversation} labels={labels} panelOpen={panelOpen} actions={actions} />;
}

function Reader({
  conversation,
  labels,
  panelOpen,
  actions,
}: {
  conversation: ConversationDetail;
  /** The mailbox's own labels. */
  labels: MailLabel[];
  panelOpen: boolean;
  actions: ReaderActions;
}) {
  const { messages } = conversation;
  const own = labels.filter((label) => conversation.labels.includes(label.id));
  const last = messages[messages.length - 1];
  const canReplyAll = last ? last.to.length + last.cc.length > 1 : false;
  const muted = conversation.priorityOverride === "mute";
  const pinned = conversation.priorityOverride === "boost";

  return (
    <section aria-label={conversation.subject || "Conversation"} className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-border px-2 sm:px-4" role="toolbar" aria-label="Conversation actions">
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="Back to the list" onClick={actions.onBack}>
          <ArrowLeft aria-hidden="true" />
        </Button>
        <ToolbarButton label={conversation.isArchived ? "Move to inbox" : "Archive"} shortcut="E" onClick={actions.onArchive}>
          {conversation.isArchived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
        </ToolbarButton>
        <SnoozeMenu snoozedUntil={conversation.snoozedUntil} onSnooze={actions.onSnooze} />
        <ToolbarButton label="Mark as unread" shortcut="U" onClick={actions.onUnread}>
          <Mail aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton label={conversation.isStarred ? "Remove star" : "Star"} shortcut="S" pressed={conversation.isStarred} onClick={actions.onStar}>
          <Star className={cn(conversation.isStarred && "fill-current text-warning-600")} aria-hidden="true" />
        </ToolbarButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="max-md:size-10" aria-label="More actions">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuItem onSelect={() => actions.onCompose("forward")}>
              <Forward aria-hidden="true" />
              Forward
            </DropdownMenuItem>
            {labels.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{conversation.provider === "outlook" ? "Categories" : "Labels"}</DropdownMenuLabel>
                <div className="max-h-48 overflow-y-auto">
                  {labels.map((label) => (
                    <DropdownMenuCheckboxItem key={label.id} checked={conversation.labels.includes(label.id)} onCheckedChange={(on) => actions.onLabel(label.id, on === true)}>
                      <span className="truncate">{label.name}</span>
                    </DropdownMenuCheckboxItem>
                  ))}
                </div>
              </>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Priority</DropdownMenuLabel>
            {pinned ? null : (
              <DropdownMenuItem onSelect={() => actions.onPriority("boost")}>
                <Flag aria-hidden="true" />
                Always show in Priority
              </DropdownMenuItem>
            )}
            {muted ? null : (
              <DropdownMenuItem onSelect={() => actions.onPriority("mute")}>
                <FlagOff aria-hidden="true" />
                Keep out of Priority
              </DropdownMenuItem>
            )}
            {pinned || muted ? (
              <DropdownMenuItem onSelect={() => actions.onPriority(null)}>
                <RotateCcw aria-hidden="true" />
                Decide automatically
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={actions.onDelete}>
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <span className="flex-1" />
        <Button
          variant={panelOpen ? "secondary" : "ghost"}
          size="sm"
          className="max-md:h-10"
          aria-pressed={panelOpen}
          onClick={actions.onTogglePanel}
        >
          <Sparkles className={cn(panelOpen && "text-brand-600")} aria-hidden="true" />
          Insights
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 pb-10 pt-5 sm:px-8 sm:pt-6">
          <header>
            <h1 className="text-balance break-words text-title-3 font-semibold tracking-tight text-foreground">
              {conversation.subject || "(no subject)"}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-subtle-foreground">
              {conversation.isDevelopment ? <SampleTag /> : null}
              <span className="min-w-0 truncate">{conversation.accountEmailAddress}</span>
              {conversation.isArchived ? <span>Archived</span> : null}
              {own.map((label) => <span key={label.id} className="max-w-40 truncate rounded-[5px] border border-border px-1.5 text-muted-foreground">{label.name}</span>)}
              {conversation.snoozedUntil ? (
                <span>
                  Snoozed until{" "}
                  <LocalTime iso={conversation.snoozedUntil} options={{ weekday: "short", hour: "numeric", minute: "2-digit" }} />
                </span>
              ) : null}
            </p>
            <PriorityNote conversation={conversation} />
          </header>

          <ol className="mt-5 border-t border-border">
            {messages.map((message, index) => (
              <Message
                key={message.id}
                message={message}
                ownerEmail={conversation.accountEmailAddress}
                initiallyOpen={index === messages.length - 1}
                onCompose={actions.onCompose}
              />
            ))}
          </ol>

          <div className="mt-6 flex flex-wrap gap-2">
            <Button variant="outline" className="max-md:h-11 max-md:flex-1" onClick={() => actions.onCompose("reply")}>
              <Reply aria-hidden="true" />
              Reply
            </Button>
            {canReplyAll ? (
              <Button variant="outline" className="max-md:h-11 max-md:flex-1" onClick={() => actions.onCompose("reply-all")}>
                <ReplyAll aria-hidden="true" />
                Reply all
              </Button>
            ) : null}
            <Button variant="outline" className="max-md:h-11 max-md:flex-1" onClick={() => actions.onCompose("forward")}>
              <Forward aria-hidden="true" />
              Forward
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Says why a conversation is in Priority, in the words of the rules that fired. */
function PriorityNote({ conversation }: { conversation: ConversationDetail }) {
  const { priorityOverride, priorityReasons } = conversation;
  if (priorityOverride === "mute") {
    return <p className="mt-2 text-caption text-muted-foreground">You keep this conversation out of Priority.</p>;
  }
  const text = [
    ...(priorityOverride === "boost" ? ["You always show this in Priority"] : []),
    ...priorityReasons.slice(0, 3).map((reason) => reason.detail),
  ].join(" · ");
  if (!text) return null;
  return (
    <p className="mt-2 flex items-start gap-1.5 text-caption text-warning-700">
      <Flag className="mt-px size-3.5 shrink-0" aria-label="Priority:" />
      {text}
    </p>
  );
}

function ToolbarButton({
  label,
  shortcut,
  pressed,
  onClick,
  children,
}: {
  label: string;
  shortcut: string;
  pressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={`${label} (${shortcut})`} side="bottom">
      <Button variant="ghost" size="icon-sm" className="max-md:size-10" aria-label={label} aria-pressed={pressed} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}

function SnoozeMenu({ snoozedUntil, onSnooze }: { snoozedUntil: string | null; onSnooze: (untilIso: string | null) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="max-md:size-10" aria-label="Snooze" title="Snooze">
          <AlarmClock aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80 [&_[role=menuitem]]:whitespace-nowrap">
        <DropdownMenuLabel>Bring back to the inbox</DropdownMenuLabel>
        <SnoozeOptions onSnooze={onSnooze} />
        {snoozedUntil ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onSnooze(null)}>Return to the inbox now</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Mounted only while the menu is open, so the times are always current. */
function SnoozeOptions({ onSnooze }: { onSnooze: (untilIso: string) => void }) {
  const [presets] = React.useState(() => timePresets());
  return presets.map(({ label, at }) => (
    <DropdownMenuItem key={label} onSelect={() => onSnooze(at.toISOString())}>
      {label}
      <span className="ml-auto pl-4 text-caption text-subtle-foreground">{shortDateTime(at)}</span>
    </DropdownMenuItem>
  ));
}

function Message({
  message,
  ownerEmail,
  initiallyOpen,
  onCompose,
}: {
  message: MessageView;
  ownerEmail: string;
  initiallyOpen: boolean;
  onCompose: ReaderActions["onCompose"];
}) {
  const [open, setOpen] = React.useState(initiallyOpen);
  const contentId = `message-body-${message.id}`;
  const sender = message.isFromOwner ? "You" : message.from.name || message.from.email;
  const nameOf = (person: { name: string; email: string }) =>
    person.email.toLowerCase() === ownerEmail.toLowerCase() ? "you" : person.name || person.email;
  const files = message.attachments.filter((attachment) => !attachment.isInline);

  // Insights link to the message a quote comes from.
  React.useEffect(() => {
    const reveal = (event: Event) => {
      if ((event as CustomEvent<string>).detail === message.id) setOpen(true);
    };
    window.addEventListener("inbox:reveal-message", reveal);
    return () => window.removeEventListener("inbox:reveal-message", reveal);
  }, [message.id]);

  return (
    <li id={`message-${message.id}`} className="scroll-mt-2 border-b border-border">
      <div className="group/message relative flex items-start gap-3 py-3.5">
        <PersonTrigger person={message.from.email} name={message.from.name || message.from.email} className="relative z-10 shrink-0 rounded-full"><Avatar name={message.from.name || message.from.email} aria-hidden="true" /></PersonTrigger>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={contentId}
              onClick={() => setOpen(!open)}
              className="min-w-0 truncate text-left text-body font-semibold text-foreground outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-brand-500/60"
            >
              {sender}
            </button>
            {open && !message.isFromOwner ? (
              <span className="hidden min-w-0 truncate text-caption text-subtle-foreground sm:block">{message.from.email}</span>
            ) : null}
            <LocalTime
              iso={message.sentAt}
              options={{ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }}
              className="ml-auto shrink-0 text-caption text-subtle-foreground"
            />
          </div>
          <p className="truncate text-caption text-muted-foreground">
            {open ? (
              <>
                to {message.to.length ? <Recipients people={message.to} nameOf={nameOf} /> : "undisclosed recipients"}
                {message.cc.length ? <>, cc <Recipients people={message.cc} nameOf={nameOf} /></> : null}
              </>
            ) : message.snippet}
          </p>
        </div>
      </div>
      {open ? (
        <div id={contentId} className="pb-6 sm:pl-11">
          <MessageBody message={message} />
          {files.length > 0 ? (
            <ul aria-label="Attachments" className="mt-4 flex flex-wrap gap-2">
              {files.map((file) => (
                <li key={file.id}>
                  <a
                    href={`/api/inbox/attachments/${file.id}`}
                    download={file.filename}
                    className="flex h-10 max-w-72 items-center gap-2.5 rounded-lg border border-border px-3 text-[13px] text-foreground transition-colors hover:border-border-strong hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                  >
                    <Download className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
                    <span className="min-w-0 truncate font-medium">{file.filename}</span>
                    <span className="shrink-0 text-caption text-subtle-foreground">{formatBytes(file.sizeBytes)}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          {initiallyOpen ? null : (
            <Button variant="ghost" size="xs" className="mt-3" onClick={() => onCompose("reply", message.id)}>
              <Reply aria-hidden="true" />
              Reply to this message
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** Above the button that covers the header, so each name opens its own profile. */
function Recipients({ people, nameOf }: { people: { name: string; email: string }[]; nameOf: (person: { name: string; email: string }) => string }) {
  return people.map((person, index) => (
    <React.Fragment key={`${person.email}-${index}`}>
      {index > 0 ? ", " : null}
      <PersonTrigger person={person.email} name={person.name || person.email} className="relative z-10 rounded underline-offset-2 hover:text-foreground hover:underline">{nameOf(person)}</PersonTrigger>
    </React.Fragment>
  ));
}
