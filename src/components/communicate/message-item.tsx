"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bookmark, BookmarkCheck, CalendarDays, CheckCircle2, CircleDot, Copy, Forward, History, Languages, Link2, ListPlus, Loader2, MessageSquareReply, MessagesSquare, MoreHorizontal, Pencil, Phone, PhoneMissed, Pin, PinOff, SmilePlus, Trash2, Video,
} from "lucide-react";
import { useCalls } from "@/components/communicate/call-layer";
import { Attachments } from "@/components/communicate/attachments";
import { EmojiPicker, QuickReactions } from "@/components/communicate/emoji-picker";
import { MessageText } from "@/components/communicate/message-text";
import { PersonTrigger } from "@/components/people/person-popover";
import { GuestTag, ListTime, PersonAvatar, useClock, useCoarsePointer } from "@/components/communicate/shared";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { decodeMentions, encodeMentions } from "@/lib/communicate/format";
import { describeSystem, formatDuration, QUICK_REACTIONS, type ConversationDetail, type MessageView } from "@/lib/communicate/model";
import { useChatPrefs } from "@/lib/communicate/chat-prefs";
import type { Outgoing } from "@/lib/communicate/store";
import { showTime } from "@/lib/display-clock";
import { cn } from "@/lib/utils";

export interface MessageActions {
  react: (message: MessageView, emoji: string) => void;
  reply?: (message: MessageView) => void;
  thread?: (message: MessageView) => void;
  startEdit: (message: MessageView | null) => void;
  edit: (message: MessageView, body: string) => Promise<boolean>;
  remove: (message: MessageView) => void;
  pin: (message: MessageView) => void;
  save: (message: MessageView) => void;
  resolve: (message: MessageView) => void;
  forward: (message: MessageView) => void;
  versions: (message: MessageView) => void;
  translate?: (message: MessageView) => void;
  followUp?: (message: MessageView) => void;
  jump: (id: string, seq: number) => void;
  call: (media: "audio" | "video") => void;
  joinCall: (callId: string) => void;
}

const quiet = "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60";

export const MessageItem = React.memo(function MessageItem({
  message, first, detail, me, editing, highlighted, inThread, translation, tabIndex, actions,
}: {
  message: MessageView;
  /** Shows who wrote it; the next ones by the same person follow without. */
  first: boolean;
  detail: ConversationDetail;
  me: string | null;
  editing: boolean;
  highlighted: boolean;
  inThread?: boolean;
  translation?: { text?: string; language?: string; problem?: string } | null;
  tabIndex?: number;
  actions: MessageActions;
}) {
  const clock = useClock();
  const coarse = useCoarsePointer();
  const [near, setNear] = React.useState(false);
  const [menu, setMenu] = React.useState(false);
  const [options, setOptions] = React.useState<Spot | boolean>(false);
  if (message.kind === "system") return <SystemLine message={message} />;

  const mine = message.senderId !== null && message.senderId === me;
  const deleted = message.deletedAt !== null;
  const member = detail.members.find((person) => person.id === message.senderId);
  const callsMe = !deleted && message.mentions.some((person) => person.id === me);
  const card = message.kind === "call" || message.kind === "meeting";
  const showTools = !deleted && !editing && !card && (near || menu || options !== false || coarse);

  return (
    <article
      id={`message-${message.id}`}
      data-message={message.id}
      tabIndex={tabIndex}
      aria-label={`${message.senderName}, ${clock.time(message.createdAt)}`}
      onContextMenu={(event) => {
        // Links, pictures and chosen text keep the browser's own menu.
        if (deleted || editing || card || (event.target as HTMLElement).closest("a,img,video,audio,textarea,input") || window.getSelection()?.toString()) return;
        event.preventDefault();
        const box = event.currentTarget.getBoundingClientRect();
        setOptions({ x: event.clientX - box.x, y: event.clientY - box.y });
      }}
      onPointerEnter={(event) => event.pointerType === "mouse" && setNear(true)}
      onPointerLeave={() => setNear(false)}
      onFocus={() => setNear(true)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setNear(false)}
      className={cn(
        "group/message relative flex gap-3 px-3 py-0.5 outline-none transition-colors duration-500 focus-visible:bg-surface md:px-4 [@media(hover:hover)]:hover:bg-surface",
        first && "mt-2.5 pt-1",
        callsMe && "bg-warning-50",
        highlighted && "bg-brand-50 duration-0",
      )}
    >
      <div className="w-8 shrink-0">
        {first ? message.senderId ? <PersonTrigger person={`u_${message.senderId}`} name={message.senderName} tabIndex={-1} className="mt-0.5 block rounded-full"><PersonAvatar id={message.senderId} name={message.senderName} presence={false} /></PersonTrigger> : <PersonAvatar id={null} name={message.senderName} presence={false} className="mt-0.5" /> : <time dateTime={message.createdAt} className="invisible block pt-1 text-right text-[10px] tabular-nums leading-4 text-subtle-foreground group-hover/message:visible">{clock.time(message.createdAt).replace(/\s?[AP]M$/i, "")}</time>}
      </div>
      <div className="min-w-0 flex-1 pr-9 md:pr-0">
        {first ? (
          <p className="flex min-w-0 items-baseline gap-2">
            {message.senderId ? <PersonTrigger person={`u_${message.senderId}`} name={message.senderName} tabIndex={tabIndex} className="min-w-0 truncate text-body font-semibold underline-offset-4 hover:underline">{message.senderName}</PersonTrigger> : <span className="truncate text-body font-semibold">{message.senderName}</span>}
            {member?.guest ? <GuestTag company={member.company} /> : null}
            <time dateTime={message.createdAt} title={clock.full(message.createdAt)} className="shrink-0 text-caption tabular-nums text-subtle-foreground">{clock.time(message.createdAt)}</time>
          </p>
        ) : null}
        {message.pinnedAt && !deleted ? <p className="flex items-center gap-1 text-caption text-muted-foreground"><Pin className="size-3" aria-hidden="true" />Pinned</p> : null}
        {message.meta.forwarded && !deleted ? <p className="text-caption text-muted-foreground">Forwarded from {message.meta.forwarded.senderName}, <ListTime iso={message.meta.forwarded.at} /></p> : null}
        {message.replyTo && !deleted ? (
          <button type="button" onClick={() => actions.jump(message.replyTo!.id, message.replyTo!.seq)} className={cn(quiet, "mb-0.5 block max-w-full truncate border-l-2 border-border-strong pl-2 text-left text-[13px] text-muted-foreground hover:text-foreground")}>
            <span className="font-medium">{message.replyTo.senderName}</span> {message.replyTo.preview}
          </button>
        ) : null}
        {!inThread && message.threadRootId && !deleted ? <p className="text-caption text-muted-foreground">From a thread</p> : null}

        {deleted ? (
          <p className="text-body italic text-subtle-foreground">Message deleted</p>
        ) : editing ? (
          <EditBox message={message} onCancel={() => actions.startEdit(null)} onSave={(body) => actions.edit(message, body)} detail={detail} />
        ) : card ? (
          message.kind === "call" ? <CallCard message={message} mine={mine} actions={actions} detail={detail} /> : <MeetingCard message={message} />
        ) : (
          <>
            {message.body ? <MessageText body={message.body} mentions={message.mentions} me={me} className="text-body leading-[22px]" /> : null}
            {message.editedAt ? <button type="button" onClick={() => actions.versions(message)} className={cn(quiet, "text-caption text-subtle-foreground hover:underline")}>Edited</button> : null}
            {message.files.length > 0 ? <Attachments files={message.files} /> : null}
          </>
        )}

        {translation ? (
          <div className="mt-1.5 border-l-2 border-brand-300 pl-3" aria-live="polite">
            {translation.text ? <><p className="text-caption text-muted-foreground">Translated to {translation.language} by AI</p><p className="whitespace-pre-wrap text-body leading-[22px]">{translation.text}</p></> : <p className="text-[13px] text-muted-foreground">{translation.problem ?? "Translating…"}</p>}
          </div>
        ) : null}

        {message.reactions.length > 0 ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {message.reactions.map((reaction) => (
              <Tooltip key={reaction.emoji} content={reaction.names.length ? `${reaction.names.join(", ")}${reaction.count > reaction.names.length ? ` and ${reaction.count - reaction.names.length} more` : ""}` : "You"}>
                <button type="button" disabled={!detail.can.react} aria-pressed={reaction.mine} aria-label={`${reaction.emoji}, ${reaction.count}`} onClick={() => actions.react(message, reaction.emoji)} className={cn("flex h-7 items-center gap-1.5 rounded-full border px-2 text-[13px] tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60", reaction.mine ? "border-brand-500 bg-brand-50 font-medium text-brand-700" : "bg-background text-muted-foreground hover:border-border-strong")}>
                  <span className="text-sm leading-none">{reaction.emoji}</span>{reaction.count}
                </button>
              </Tooltip>
            ))}
          </div>
        ) : null}

        {!inThread && message.replyCount > 0 && actions.thread ? (
          <button type="button" onClick={() => actions.thread!(message)} className={cn(quiet, "group/thread mt-1 flex max-w-full items-center gap-2 py-0.5 pr-2 text-[13px]")}>
            <span className="flex -space-x-1.5">{message.threadPeople.slice(0, 3).map((person) => <PersonAvatar key={person.id} id={person.id} name={person.name} size="xs" presence={false} className="rounded-full ring-2 ring-background [&>*]:size-5 [&>*]:text-[9px]" />)}</span>
            <span className="font-medium text-brand-700 group-hover/thread:underline">{message.replyCount === 1 ? "1 reply" : `${message.replyCount} replies`}</span>
            {message.resolvedAt ? <span className="flex items-center gap-1 text-success-700"><CheckCircle2 className="size-3.5" aria-hidden="true" />Resolved</span> : message.lastReplyAt ? <span className="truncate text-subtle-foreground">Last <ListTime iso={message.lastReplyAt} /></span> : null}
          </button>
        ) : null}
      </div>

      {showTools ? (
        <div className={cn("absolute right-2 z-[1] flex items-center md:right-4", coarse ? "top-0.5" : "-top-3.5 rounded-lg border bg-elevated p-0.5 shadow-sm")}>
          {coarse ? null : (
            <>
              {detail.can.react ? QUICK_REACTIONS.slice(0, 3).map((emoji) => <button key={emoji} type="button" className={cn(tool, "text-[15px] max-lg:hidden")} aria-label={`React with ${emoji}`} aria-pressed={message.reactions.some((reaction) => reaction.emoji === emoji && reaction.mine)} onClick={() => actions.react(message, emoji)}>{emoji}</button>) : null}
              {detail.can.react ? <EmojiPicker onOpenChange={setMenu} onPick={(emoji) => actions.react(message, emoji)}><button type="button" className={tool} aria-label="Add a reaction"><SmilePlus aria-hidden="true" /></button></EmojiPicker> : null}
              {actions.reply && detail.can.post ? <Tooltip content="Reply"><button type="button" className={tool} aria-label="Reply" onClick={() => actions.reply!(message)}><MessageSquareReply aria-hidden="true" /></button></Tooltip> : null}
              {actions.thread && (detail.can.post || message.replyCount > 0) ? <Tooltip content="Thread"><button type="button" className={tool} aria-label="Open thread" onClick={() => actions.thread!(message)}><MessagesSquare aria-hidden="true" /></button></Tooltip> : null}
            </>
          )}
          <button type="button" className={cn(tool, coarse && "size-9 text-subtle-foreground")} aria-label="More actions" aria-haspopup="menu" aria-expanded={options !== false} onClick={() => setOptions(true)}><MoreHorizontal aria-hidden="true" /></button>
        </div>
      ) : null}
      {options !== false ? <MessageMenu at={options === true ? null : options} message={message} mine={mine} detail={detail} coarse={coarse} onClose={() => setOptions(false)} actions={actions} /> : null}
    </article>
  );
});

/** Where the pointer was, within the row. */
interface Spot {
  x: number;
  y: number;
}
const tool = "flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 md:size-7 [&_svg]:size-4";

/** The same menu from the button and from a right click or a long press. */
function MessageMenu({ at, message, mine, detail, coarse, onClose, actions }: { at: Spot | null; message: MessageView; mine: boolean; detail: ConversationDetail; coarse: boolean; onClose: () => void; actions: MessageActions }) {
  const plain = decodeMentions(message.body, (id) => message.mentions.find((person) => person.id === id)?.name ?? "someone").text;
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild><span aria-hidden="true" tabIndex={-1} className={cn("pointer-events-none absolute", at ? "size-0" : "right-2 top-0 h-7 w-9 md:right-4")} style={at ? { left: at.x, top: at.y } : undefined} /></DropdownMenuTrigger>
      <DropdownMenuContent align={at ? "start" : "end"} sideOffset={at ? 2 : 6} aria-label="Message actions" onCloseAutoFocus={(event) => { event.preventDefault(); if (!coarse && document.activeElement === document.body) document.getElementById(`message-${message.id}`)?.focus({ preventScroll: true }); }} className="max-h-[min(80svh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
        {detail.can.react ? <><QuickReactions mine={message.reactions.filter((reaction) => reaction.mine).map((reaction) => reaction.emoji)} onPick={(emoji) => { onClose(); actions.react(message, emoji); }} /><DropdownMenuSeparator /></> : null}
        {actions.reply && detail.can.post ? <DropdownMenuItem onSelect={() => actions.reply!(message)}><MessageSquareReply aria-hidden="true" />Reply</DropdownMenuItem> : null}
        {actions.thread && (detail.can.post || message.replyCount > 0) ? <DropdownMenuItem onSelect={() => actions.thread!(message)}><MessagesSquare aria-hidden="true" />{message.replyCount > 0 ? "Open thread" : "Start a thread"}</DropdownMenuItem> : null}
        <DropdownMenuItem onSelect={() => actions.forward(message)}><Forward aria-hidden="true" />Forward</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.save(message)}>{message.saved ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}{message.saved ? "Remove from saved" : "Save for later"}</DropdownMenuItem>
        {detail.can.react ? <DropdownMenuItem onSelect={() => actions.pin(message)}>{message.pinnedAt ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}{message.pinnedAt ? "Unpin" : "Pin"}</DropdownMenuItem> : null}
        {!message.threadRootId && message.replyCount > 0 && detail.can.react ? <DropdownMenuItem onSelect={() => actions.resolve(message)}>{message.resolvedAt ? <CircleDot aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}{message.resolvedAt ? "Reopen thread" : "Mark thread resolved"}</DropdownMenuItem> : null}
        <DropdownMenuSeparator />
        {message.body ? <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(plain)}><Copy aria-hidden="true" />Copy text</DropdownMenuItem> : null}
        <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(`${window.location.origin}/communicate/${message.conversationId}?${message.threadRootId ? `thread=${message.threadRootId}&` : ""}message=${message.id}`)}><Link2 aria-hidden="true" />Copy link</DropdownMenuItem>
        {message.body && actions.translate ? <DropdownMenuItem onSelect={() => actions.translate!(message)}><Languages aria-hidden="true" />Translate</DropdownMenuItem> : null}
        {actions.followUp ? <DropdownMenuItem onSelect={() => actions.followUp!(message)}><ListPlus aria-hidden="true" />Add to follow-ups</DropdownMenuItem> : null}
        {message.editedAt ? <DropdownMenuItem onSelect={() => actions.versions(message)}><History aria-hidden="true" />Earlier versions</DropdownMenuItem> : null}
        {mine || detail.can.deleteAny ? <DropdownMenuSeparator /> : null}
        {mine && message.kind === "text" && detail.can.react ? <DropdownMenuItem onSelect={() => actions.startEdit(message)}><Pencil aria-hidden="true" />Edit</DropdownMenuItem> : null}
        {mine || detail.can.deleteAny ? <DropdownMenuItem variant="destructive" onSelect={() => actions.remove(message)}><Trash2 aria-hidden="true" />Delete</DropdownMenuItem> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EditBox({ message, detail, onCancel, onSave }: { message: MessageView; detail: ConversationDetail; onCancel: () => void; onSave: (body: string) => Promise<boolean> }) {
  const [start] = React.useState(() => decodeMentions(message.body, (id) => message.mentions.find((person) => person.id === id)?.name ?? detail.members.find((person) => person.id === id)?.name ?? "someone"));
  const [text, setText] = React.useState(start.text);
  const [saving, setSaving] = React.useState(false);
  const { enterSends } = useChatPrefs();
  const area = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => {
    const element = area.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
  }, []);
  React.useLayoutEffect(() => {
    if (!area.current) return;
    area.current.style.height = "auto";
    area.current.style.height = `${Math.min(area.current.scrollHeight + 2, 320)}px`;
  }, [text]);
  async function save() {
    const body = encodeMentions(text.trim(), start.picked);
    if (!body && message.files.length === 0) return;
    if (body === message.body) return onCancel();
    setSaving(true);
    if (!(await onSave(body))) setSaving(false);
  }
  return (
    <div className="py-1">
      <textarea
        ref={area}
        value={text}
        aria-label="Edit message"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey || (enterSends && !event.shiftKey)) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          }
        }}
        className="block w-full resize-none rounded-lg border border-brand-500 bg-background px-3 py-2 text-base leading-6 outline-none md:text-body md:leading-[22px]"
      />
      <div className="mt-1.5 flex items-center gap-2"><Button size="xs" loading={saving} onClick={() => void save()}>Save</Button><Button size="xs" variant="ghost" onClick={onCancel}>Cancel</Button><span className="hidden text-caption text-subtle-foreground md:inline">{enterSends ? "Enter" : "Ctrl+Enter"} to save, Esc to cancel</span></div>
    </div>
  );
}

function SystemLine({ message }: { message: MessageView }) {
  const clock = useClock();
  return <p id={`message-${message.id}`} title={clock.full(message.createdAt)} className="px-14 py-1.5 text-center text-caption text-muted-foreground">{describeSystem(message.meta, message.senderName)}</p>;
}

function CallCard({ message, mine, detail, actions }: { message: MessageView; mine: boolean; detail: ConversationDetail; actions: MessageActions }) {
  const { status, media, callId, durationSeconds } = message.meta;
  const running = status === "ringing" || status === "active";
  const missed = status === "missed" || status === "cancelled" || status === "declined";
  const Icon = missed ? PhoneMissed : media === "video" ? Video : Phone;
  const kind = media === "video" ? "Video call" : "Call";
  const { current, elsewhere } = useCalls();
  const text = running ? `${kind} in progress` : status === "missed" ? (mine ? "No answer" : "Missed call") : status === "cancelled" && !mine ? "Missed call" : status === "declined" ? "Call declined" : status === "cancelled" ? "Call cancelled" : `${kind} ended${durationSeconds ? `, ${formatDuration(durationSeconds)}` : ""}`;
  return (
    <div className={cn("flex max-w-sm flex-wrap items-center gap-x-2.5", running && "mt-1 rounded-lg border border-live-200 bg-live-50 py-2 pl-3 pr-2")}>
      <Icon className={cn("size-4 shrink-0", running ? "text-live-700" : missed && !mine ? "text-danger-700" : "text-muted-foreground")} aria-hidden="true" />
      <p className={cn("min-w-0 truncate text-[13px]", running ? "flex-1 font-medium" : "text-muted-foreground", missed && !mine && "font-medium text-danger-700")}>{text}</p>
      {running && callId === current?.id ? <span className="text-caption text-muted-foreground">You&apos;re in it</span> : running && callId ? <Button size="xs" variant="live" onClick={() => actions.joinCall(callId)}>{elsewhere === callId ? "Move here" : "Join"}</Button> : detail.can.call ? <Button size="xs" variant="ghost" disabled={current !== null} className={cn("max-md:h-9", !missed && "[@media(hover:hover)]:opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100")} onClick={() => actions.call(media ?? "audio")}>Call again</Button> : null}
    </div>
  );
}

function MeetingCard({ message }: { message: MessageView }) {
  const { title, startUtc, endUtc, joinPath, meetingId, recap } = message.meta;
  const clock = useClock();
  if (recap) {
    return (
      <div className="mt-1 max-w-xl rounded-lg border bg-background px-3 py-2.5 text-[13px] leading-5">
        <p className="font-semibold">Recap of {title}</p>
        {recap.summary ? <p className="mt-1">{recap.summary}</p> : null}
        {recap.decisions.length ? <><p className="mt-2 font-medium">Decisions</p><ul className="list-disc pl-5">{recap.decisions.map((item, index) => <li key={index}>{item}</li>)}</ul></> : null}
        {recap.actions.length ? <><p className="mt-2 font-medium">Follow-ups</p><ul className="list-disc pl-5">{recap.actions.map((item, index) => <li key={index}>{item.title}{item.owner ? `, ${item.owner}` : ""}{item.due ? `, due ${showTime(item.due, { dateStyle: "medium" })}` : ""}</li>)}</ul></> : null}
        {meetingId ? <Link href={`/meetings/${meetingId}`} className="mt-2 inline-block font-medium text-brand-700 hover:underline">Open meeting</Link> : null}
      </div>
    );
  }
  return (
    <div className="mt-1 flex max-w-md items-center gap-3 rounded-lg border bg-background py-2 pl-3 pr-2">
      <CalendarDays className="size-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1 text-[13px]">
        <p className="truncate font-medium">{title}</p>
        <p className="truncate text-muted-foreground">{startUtc ? `${showTime(startUtc, { weekday: "short", day: "numeric", month: "short" })}, ${clock.time(startUtc)}${endUtc ? ` to ${clock.time(endUtc)}` : ""}` : "Meeting started"}</p>
      </div>
      {meetingId ? <Link href={`/meetings/${meetingId}`} className={buttonVariants({ size: "xs", variant: "ghost" })}>Details</Link> : null}
      {joinPath ? <Link href={joinPath} className={buttonVariants({ size: "xs", variant: "outline" })}>Join</Link> : null}
    </div>
  );
}

/** Written here, not confirmed by the server yet. */
export function OutgoingItem({ item, name, people, me, first, onRetry, onDiscard }: { item: Outgoing; name: string; people: { id: string; name: string }[]; me: string | null; first: boolean; onRetry: () => void; onDiscard: () => void }) {
  return (
    <article aria-label="Your message, on its way" className={cn("animate-message-in flex gap-3 px-3 py-0.5 md:px-4", first && "mt-2.5 pt-1")}>
      <div className="w-8 shrink-0">{first ? <PersonAvatar id={me} name={name} presence={false} className="mt-0.5" /> : null}</div>
      <div className="min-w-0 flex-1">
        {first ? <p className="truncate text-body font-semibold">{name}</p> : null}
        <div className={cn(item.state !== "failed" && "opacity-60")}>
          {item.body ? <MessageText body={item.body} mentions={people} me={me} className="text-body leading-[22px]" /> : null}
          {item.files.length ? <Attachments files={item.files} /> : null}
        </div>
        {item.state === "failed" ? (
          <p role="alert" className="flex flex-wrap items-center gap-x-3 text-caption text-danger-700">Not sent. {item.problem}<button type="button" className="font-semibold underline underline-offset-2" onClick={onRetry}>Try again</button><button type="button" className="font-semibold underline underline-offset-2" onClick={onDiscard}>Delete</button></p>
        ) : item.state === "waiting" ? (
          <p className="text-caption text-muted-foreground">Goes out when you&apos;re back online</p>
        ) : (
          <p className="flex items-center gap-1 text-caption text-subtle-foreground"><Loader2 className="size-3 animate-spin" aria-hidden="true" />Sending</p>
        )}
      </div>
    </article>
  );
}
