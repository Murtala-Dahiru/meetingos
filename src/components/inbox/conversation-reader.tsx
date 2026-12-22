"use client";

import * as React from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  BellOff,
  CalendarClock,
  ChevronRight,
  FileDown,
  Flame,
  Forward,
  ImageOff,
  MailCheck,
  MoreHorizontal,
  Reply,
  ReplyAll,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { cn, getInitials } from "@/lib/utils";
import {
  formatBytes,
  type ConversationDetail,
  type ConversationListItem,
  type MessageView,
} from "@/lib/inbox/model";
import {
  deleteConversationAction,
  priorityOverrideAction,
  snoozeAction,
} from "@/app/(app)/inbox/actions";

/**
 * Area D — the conversation reader: sticky actions, threaded messages,
 * sanitized HTML bodies with image consent, attachments, and the explainable
 * priority line. Marks the conversation read on open.
 */

function pseudoItem(conversation: ConversationDetail): Pick<ConversationListItem, "id" | "isStarred" | "isRead"> {
  return { id: conversation.id, isStarred: conversation.isStarred, isRead: conversation.isRead };
}

export function ConversationReader({
  conversation,
  requestedId,
  onBack,
  onToggleStar,
  onMarkRead,
  onArchive,
  onCompose,
  onAiPanelToggle,
  aiPanelOpen,
}: {
  conversation: ConversationDetail | null;
  requestedId: string | null;
  onBack: () => void;
  onToggleStar: (item: Pick<ConversationListItem, "id" | "isStarred">) => void;
  onMarkRead: (ids: string[], read: boolean) => void;
  onArchive: (ids: string[], archived: boolean) => void;
  onCompose: (kind: "reply" | "reply-all" | "forward") => void;
  onAiPanelToggle: () => void;
  aiPanelOpen: boolean;
}) {
  const { toast } = useToast();
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  // Mark read on open (once per conversation).
  React.useEffect(() => {
    if (conversation && !conversation.isRead) {
      onMarkRead([conversation.id], true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per conversation id
  }, [conversation?.id]);

  if (requestedId && !conversation) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-background px-6 text-center">
        <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground">
          <Ban className="size-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">This conversation isn&apos;t available</p>
          <p className="mt-1 max-w-xs text-xs text-muted-foreground">
            It may have been deleted on the provider, or it belongs to a different account.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          Back to the list
        </Button>
      </div>
    );
  }

  if (!conversation) {
    return (
      <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-background px-6 text-center md:flex">
        <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-brand-600">
          <Reply className="size-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">Select a conversation</p>
          <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
            Move with <kbd className="rounded border border-border bg-surface px-1 font-sans text-2xs">j</kbd>{" "}
            /{" "}
            <kbd className="rounded border border-border bg-surface px-1 font-sans text-2xs">k</kbd>, open with{" "}
            <kbd className="rounded border border-border bg-surface px-1 font-sans text-2xs">Enter</kbd> — replies are one keypress away.
          </p>
        </div>
      </div>
    );
  }

  const participantsLine = conversation.messages[0]
    ? `${conversation.messages[0]!.from.name} → ${conversation.messages[0]!.to.map((participant) => participant.name).join(", ") || "you"}`
    : "";

  async function handleDelete() {
    setDeleting(true);
    const result = await deleteConversationAction(conversation!.id);
    setDeleting(false);
    setConfirmDelete(false);
    toast({
      title: result.ok ? "Conversation deleted" : "Delete failed",
      description: result.message,
      variant: result.ok ? "success" : "danger",
    });
    if (result.ok) onBack();
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-background">
      {/* Sticky toolbar */}
      <div className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-0.5 border-b border-border bg-background/95 px-2 backdrop-blur sm:px-3">
        <Button variant="ghost" size="icon-sm" aria-label="Back to list" className="md:hidden" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
        </Button>
        <Tooltip content={conversation.isStarred ? "Remove star (s)" : "Star (s)"}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={conversation.isStarred ? "Remove star" : "Star"}
            aria-pressed={conversation.isStarred}
            className={conversation.isStarred ? "text-warning-600" : undefined}
            onClick={() => onToggleStar(pseudoItem(conversation))}
          >
            <Star className={cn(conversation.isStarred && "fill-current")} aria-hidden="true" />
          </Button>
        </Tooltip>
        <SnoozeMenu onSnooze={async (iso) => {
          const result = await snoozeAction(conversation.id, iso);
          toast({ title: result.ok ? "Snoozed" : "Couldn't snooze", description: result.message, variant: result.ok ? "success" : "danger" });
          if (result.ok) onBack();
        }} />
        <Tooltip content={conversation.isArchived ? "Restore (e)" : "Archive (e)"}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={conversation.isArchived ? "Restore conversation" : "Archive conversation"}
            onClick={() => {
              onArchive([conversation.id], !conversation.isArchived);
              if (!conversation.isArchived) onBack();
            }}
          >
            {conversation.isArchived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
          </Button>
        </Tooltip>
        <Tooltip content="Mark unread (u)">
          <Button
            variant="ghost"
            size="sm"
            aria-label="Mark unread"
            onClick={() => {
              onMarkRead([conversation.id], false);
              onBack();
            }}
          >
            <MailCheck aria-hidden="true" />
            <span className="hidden text-2xs font-medium sm:inline">Unread</span>
          </Button>
        </Tooltip>

        <span className="ml-auto" />

        <Button variant="outline" size="sm" onClick={() => onCompose("reply")}>
          <Reply aria-hidden="true" />
          Reply
        </Button>
        {((conversation.messages[conversation.messages.length - 1]?.to.length ?? 0) > 1) ? (
          <Button variant="ghost" size="sm" onClick={() => onCompose("reply-all")} className="hidden lg:inline-flex">
            <ReplyAll aria-hidden="true" />
            Reply all
          </Button>
        ) : null}
        <Button variant="ghost" size="icon-sm" aria-label="Forward (f)" onClick={() => onCompose("forward")}>
          <Forward aria-hidden="true" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More actions">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>Priority</DropdownMenuLabel>
            <DropdownMenuItem onClick={async () => {
              await priorityOverrideAction(conversation.id, "boost");
              toast({ title: "Pinned to Priority", variant: "success" });
            }}>
              <Flame aria-hidden="true" />
              Always prioritize
            </DropdownMenuItem>
            <DropdownMenuItem onClick={async () => {
              await priorityOverrideAction(conversation.id, "mute");
              toast({ title: "Muted for priority", description: "It stays in All Inbox.", variant: "success" });
            }}>
              <BellOff aria-hidden="true" />
              Never prioritize
            </DropdownMenuItem>
            <DropdownMenuItem onClick={async () => {
              await priorityOverrideAction(conversation.id, null);
              toast({ title: "Priority reset to automatic", variant: "success" });
            }}>
              Reset to automatic
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Danger zone</DropdownMenuLabel>
            <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" />
              Delete everywhere…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tooltip content={aiPanelOpen ? "Hide intelligence panel" : "Show intelligence panel"}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Toggle intelligence panel"
            className="xl:hidden"
            onClick={onAiPanelToggle}
          >
            <Sparkles aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>

      {/* Subject + explainable priority */}
      <div className="shrink-0 border-b border-border px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          {conversation.isDevelopment ? (
            <span className="rounded border border-warning-200 bg-warning-50 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-warning-700">
              Dev
            </span>
          ) : null}
          <span className="text-2xs font-medium uppercase tracking-wide text-subtle-foreground">
            {conversation.accountEmailAddress}
          </span>
          {conversation.folder === "sent" ? (
            <span className="text-2xs text-subtle-foreground">· Sent</span>
          ) : null}
        </div>
        <h2 className="mt-1 text-lg font-semibold tracking-tight text-foreground">
          {conversation.subject || "(no subject)"}
        </h2>
        {conversation.priorityReasons.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {conversation.priorityOverride !== "mute" ? (
              conversation.priorityReasons.slice(0, 3).map((reason) => (
                <span
                  key={reason.kind}
                  className="inline-flex items-center gap-1 rounded-full border border-warning-200 bg-warning-50 px-2 py-0.5 text-2xs text-warning-700"
                >
                  <Flame className="size-2.5" aria-hidden="true" />
                  {reason.detail}
                </span>
              ))
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-2xs text-muted-foreground">
                <BellOff className="size-2.5" aria-hidden="true" />
                Muted — stays out of Priority
              </span>
            )}
          </div>
        ) : null}
      </div>

      {/* Thread */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <ol className="mx-auto max-w-3xl space-y-5">
          {conversation.messages.map((message, index) => (
            <MessageCard
              key={message.id}
              message={message}
              isLast={index === conversation.messages.length - 1}
              participantsLine={index === 0 ? participantsLine : undefined}
            />
          ))}
        </ol>
        <p className="mx-auto mt-6 max-w-3xl text-center text-2xs text-subtle-foreground">
          {conversation.messages.length} message{conversation.messages.length === 1 ? "" : "s"}
          {conversation.lastSyncAt
            ? ` · synced ${new Date(conversation.lastSyncAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
            : ""}
        </p>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        tone="danger"
        title="Delete this conversation?"
        description="The conversation and its messages are removed from MeetingOS and from the connected account. This cannot be undone."
        confirmLabel="Delete everywhere"
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}

/* ─── Snooze ──────────────────────────────────────────────────────────────── */

/* Snooze dates are computed at click time — render stays pure. */
function snoozeLaterToday(): Date {
  return new Date(Date.now() + 3 * 60 * 60 * 1000);
}
function snoozeTomorrowAt9(): Date {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return tomorrow;
}
function snoozeNextMondayAt9(): Date {
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + ((8 - nextWeek.getDay()) % 7 || 7));
  nextWeek.setHours(9, 0, 0, 0);
  return nextWeek;
}

function SnoozeMenu({ onSnooze }: { onSnooze: (iso: string | null) => void }) {
  const options: { label: string; at: () => Date }[] = [
    { label: "Later today", at: snoozeLaterToday },
    { label: "Tomorrow, 9:00", at: snoozeTomorrowAt9 },
    { label: "Next week, Monday 9:00", at: snoozeNextMondayAt9 },
  ];

  return (
    <DropdownMenu>
      <Tooltip content="Snooze">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Snooze conversation">
            <CalendarClock aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
        {options.map((option) => (
          <DropdownMenuItem key={option.label} onClick={() => onSnooze(option.at().toISOString())}>
            {option.label}
            <span className="ml-auto text-2xs text-subtle-foreground">
              {option.at().toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ─── One message ─────────────────────────────────────────────────────────── */

function MessageCard({
  message,
  isLast,
  participantsLine,
}: {
  message: MessageView;
  isLast: boolean;
  participantsLine?: string;
}) {
  const [showQuoted, setShowQuoted] = React.useState(true);
  const [imagesAllowed, setImagesAllowed] = React.useState(false);
  const quotedLines = message.bodyPlain.split("\n").filter((line) => line.trimStart().startsWith(">"));
  const hasQuoted = quotedLines.length > 0;

  return (
    <li className={cn("rounded-xl border bg-background", isLast ? "border-brand-200 shadow-xs" : "border-border")}>
      <div className="flex items-start gap-3 px-4 pt-4">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
            message.isFromOwner ? "bg-brand-600 text-white" : "bg-surface-strong text-muted-foreground",
          )}
        >
          {getInitials(message.from.name) || "?"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className="text-[13px] font-semibold text-foreground">{message.from.name}</p>
            <span className="truncate text-2xs text-subtle-foreground">{message.from.email}</span>
            <span className="ml-auto shrink-0 text-2xs tabular-nums text-subtle-foreground">
              {new Date(message.sentAt).toLocaleString("en-US", {
                weekday: "short",
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
            </span>
          </div>
          <p className="truncate text-2xs text-subtle-foreground">
            {participantsLine ??
              `to ${message.to.map((participant) => participant.name).join(", ") || "you"}${
                message.cc.length > 0 ? ` · cc ${message.cc.map((participant) => participant.name).join(", ")}` : ""
              }`}
          </p>
        </div>
      </div>

      <div className="px-4 pb-4 pt-3">
        {message.bodyHtmlSanitized ? (
          <MessageHtml
            html={message.bodyHtmlSanitized}
            attachments={message.attachments}
            imagesAllowed={imagesAllowed}
            onAllowImages={() => setImagesAllowed(true)}
          />
        ) : (
          <>
            <div className={cn("whitespace-pre-wrap text-[13px] leading-relaxed text-foreground", !showQuoted && "max-h-40 overflow-hidden")}>
              {message.bodyPlain.split("\n").map((line, index) =>
                line.trimStart().startsWith(">") ? (
                  <span key={index} className="border-l-2 border-border pl-2 text-muted-foreground">
                    {line.replace(/^\s*>\s?/, "")}
                    {"\n"}
                  </span>
                ) : (
                  <span key={index}>{line}</span>
                ),
              )}
            </div>
            {hasQuoted ? (
              <button
                type="button"
                onClick={() => setShowQuoted((current) => !current)}
                className="mt-2 inline-flex items-center gap-1 text-2xs font-medium text-brand-600 hover:text-brand-700"
                aria-expanded={showQuoted}
              >
                <ChevronRight className={cn("size-3 transition-transform", showQuoted && "rotate-90")} aria-hidden="true" />
                {showQuoted ? "Hide quoted history" : `Show quoted history (${quotedLines.length} lines)`}
              </button>
            ) : null}
          </>
        )}

        {message.attachments.filter((attachment) => !attachment.isInline).length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-2">
            {message.attachments
              .filter((attachment) => !attachment.isInline)
              .map((attachment) => (
                <li key={attachment.id}>
                  <a
                    href={`/api/inbox/attachments/${attachment.id}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-brand-300 hover:bg-brand-50"
                  >
                    <FileDown className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
                    <span className="max-w-40 truncate">{attachment.filename}</span>
                    <span className="text-2xs text-subtle-foreground">{formatBytes(attachment.sizeBytes)}</span>
                  </a>
                </li>
              ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

/* ─── Sanitized HTML rendering with image consent ─────────────────────────── */

function MessageHtml({
  html,
  attachments,
  imagesAllowed,
  onAllowImages,
}: {
  html: string;
  attachments: MessageView["attachments"];
  imagesAllowed: boolean;
  onAllowImages: () => void;
}) {
  const externalImages = countExternalImages(html);

  const rendered = React.useMemo(() => {
    let output = html;
    // cid: inline references resolve to the authorized attachment route.
    for (const attachment of attachments) {
      if (attachment.isInline && attachment.contentId) {
        output = output.split(`src="cid:${attachment.contentId}"`).join(`src="/api/inbox/attachments/${attachment.id}?inline=1"`);
      }
    }
    // External images are blocked until the reader allows them (tracking-pixel defense).
    if (!imagesAllowed) {
      output = output.replace(/(<img\s[^>]*?)src="(https?:[^"]*)"/g, '$1data-blocked-src="$2" src=""');
    }
    return output;
  }, [html, attachments, imagesAllowed]);

  return (
    <div>
      {externalImages > 0 && !imagesAllowed ? (
        <button
          type="button"
          onClick={onAllowImages}
          className="mb-3 inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-surface-strong"
        >
          <ImageOff className="size-3.5" aria-hidden="true" />
          {externalImages} external image{externalImages === 1 ? "" : "s"} blocked for privacy — load them
        </button>
      ) : null}
      {/* content sanitized at ingest (server); scoped styles below neutralize layout tricks */}
      <div
        className="prose-inbox text-[13px] leading-relaxed text-foreground [&_a]:text-brand-600 [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_img]:max-w-full [&_img]:rounded-md [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-border [&_td]:p-1.5 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-surface [&_pre]:p-3"
        dangerouslySetInnerHTML={{ __html: rendered }}
      />
    </div>
  );
}

function countExternalImages(html: string): number {
  const matches = html.match(/<img\s[^>]*src="(https?:[^"]*)"/g);
  return matches?.length ?? 0;
}
