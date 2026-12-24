"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, CalendarPlus, Check, Handshake, Mail, MessagesSquare, MoreHorizontal, Phone, UserMinus, UserPlus, Video } from "lucide-react";
import { useCalls } from "@/components/communicate/call-layer";
import { conversationHref } from "@/components/communicate/shared";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/communicate/client";
import type { PersonCard } from "@/lib/people/identity";
import { cn } from "@/lib/utils";
import { composeHref, scheduleHref } from "./people-directory";
import { refreshPeople } from "./person-store";
import { contactOp, send } from "./shared";

export type PersonDialog = "connect" | { inviteTo: { id: string; name: string } };

/** What can be done with a person. The server decided which of these exist and checks each one again. */
export function usePersonActions(card: PersonCard, onLeave?: () => void) {
  const router = useRouter();
  const { toast } = useToast();
  const calls = useCalls();
  const [busy, setBusy] = React.useState<"chat" | "call" | "meet" | "add" | null>(null);
  const failed = (title: string, description: string) => toast({ title, description, variant: "danger" });
  const go = (href: string) => {
    onLeave?.();
    router.push(href);
  };

  async function chat(call = false) {
    setBusy(call ? "call" : "chat");
    const result = await api<{ id: string }>("conversations", { body: { kind: "direct", userId: card.userId, organizationId: card.can.chat!.organizationId } });
    if (result.ok && call) await calls.start(result.data.id, "audio");
    setBusy(null);
    if (!result.ok) return failed("Couldn't open the conversation", result.message);
    if (call) onLeave?.();
    else go(conversationHref(result.data.id));
  }

  /** Makes the meeting, lets them in and tells them, then goes there. */
  async function meet() {
    setBusy("meet");
    const made = await send<{ meeting: { id: string; joinPath: string } }>("/api/meetings", { body: { title: `Meeting with ${card.name}`.slice(0, 120), kind: "one-on-one" } });
    if (!made.ok) {
      setBusy(null);
      return failed("Couldn't start the meeting", made.message);
    }
    const asked = await send<{ told: boolean }>("/api/people/meet", { body: { meetingId: made.meeting.id, ref: card.ref } });
    setBusy(null);
    if (!asked.ok) failed(`Couldn't invite ${card.name}`, `${asked.message} The meeting is open; send them the link from there.`);
    else if (asked.told) toast({ title: `${card.name} was asked to join`, variant: "success" });
    else toast({ title: "Send them the link", description: `${card.name} is invited, but wasn't notified. Copy the link from the meeting.` });
    go(made.meeting.joinPath);
  }

  async function add() {
    setBusy("add");
    const result = await send<{ contactId: string }>("/api/people/add", { body: { ref: card.ref, name: card.name } });
    setBusy(null);
    if (!result.ok) return failed(`Couldn't add ${card.name}`, result.message);
    refreshPeople();
    router.refresh();
    toast({ title: `${card.name} is in your people`, variant: "success", action: { label: "Open", onClick: () => router.push(`/people/${result.contactId}`) } });
  }

  /** Into the archive, where everything recorded is kept. */
  async function remove() {
    const id = card.contact!.id;
    const result = await contactOp(id, { op: "archive", value: true });
    if (!result.ok) return failed("Couldn't remove", result.message);
    refreshPeople();
    router.refresh();
    toast({
      title: `${card.name} archived`, description: "Your notes and history are kept.", variant: "success",
      action: { label: "Undo", onClick: () => void contactOp(id, { op: "archive", value: false }).then(() => { refreshPeople(); router.refresh(); }) },
    });
  }

  async function disconnect() {
    const result = await send("/api/people/invitations", { body: { action: "disconnect", ref: card.ref } });
    if (!result.ok) return failed("Couldn't disconnect", result.message);
    refreshPeople();
    router.refresh();
    toast({ title: `You and ${card.name} are no longer connected`, variant: "success" });
  }

  return { busy, inCall: calls.busy || calls.current !== null, chat, meet, add, remove, disconnect };
}

/** The row of actions on the card, the panel and the page. Only what is possible is shown. */
export function PersonActionBar({ card, onLeave, onDialog, className }: { card: PersonCard; onLeave?: () => void; onDialog: (dialog: PersonDialog) => void; className?: string }) {
  const { can } = card;
  const actions = usePersonActions(card, onLeave);
  const more = can.connect || can.inviteTo.length > 0 || can.removeContact || card.relation === "connection" || can.chat;
  const outline = cn(buttonVariants({ size: "sm", variant: "outline" }));
  if (card.isSelf) return <div className={className}><Link href="/settings/profile" onClick={onLeave} className={outline}>Edit your profile</Link></div>;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {can.chat ? (
        <Button size="sm" loading={actions.busy === "chat"} disabled={actions.busy !== null} onClick={() => void actions.chat()}>{actions.busy === "chat" ? null : <MessagesSquare aria-hidden="true" />} Message</Button>
      ) : can.email ? (
        <Link href={composeHref(can.email)} onClick={onLeave} className={cn(buttonVariants({ size: "sm" }))}><Mail aria-hidden="true" /> Email</Link>
      ) : null}
      {can.meet ? <Button size="sm" variant="outline" loading={actions.busy === "meet"} disabled={actions.busy !== null} onClick={() => void actions.meet()}>{actions.busy === "meet" ? null : <Video aria-hidden="true" />} Meet now</Button> : null}
      {/* Together, so the menu never stands alone on a line. */}
      {(can.schedule && can.email) || can.addContact || more ? (
        <div className="flex items-center gap-2">
          {can.schedule && can.email ? <Link href={scheduleHref({ name: card.name, emailAddress: can.email })} onClick={onLeave} className={outline}><CalendarPlus aria-hidden="true" /> Schedule</Link> : null}
          {can.addContact ? <Button size="sm" variant="outline" loading={actions.busy === "add"} disabled={actions.busy !== null} onClick={() => void actions.add()}>{actions.busy === "add" ? null : <UserPlus aria-hidden="true" />} {card.contact?.archived ? "Restore" : "Add"}</Button> : null}
          {more ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="icon-sm" variant="outline" aria-label={`More actions for ${card.name}`}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="z-[70] w-60">
                {can.chat ? <DropdownMenuItem disabled={actions.inCall} onSelect={() => void actions.chat(true)}><Phone aria-hidden="true" /> Call</DropdownMenuItem> : null}
                {can.chat && can.email ? <DropdownMenuItem onSelect={() => { onLeave?.(); }} asChild><Link href={composeHref(can.email)}><Mail aria-hidden="true" /> Send an email</Link></DropdownMenuItem> : null}
                {can.connect ? <DropdownMenuItem onSelect={() => onDialog("connect")}><Handshake aria-hidden="true" /> Invite to connect</DropdownMenuItem> : null}
                {can.inviteTo.map((org) => <DropdownMenuItem key={org.id} onSelect={() => onDialog({ inviteTo: org })}><Building2 aria-hidden="true" /> <span className="truncate">Invite to {org.name}</span></DropdownMenuItem>)}
                {can.removeContact || card.relation === "connection" ? <DropdownMenuSeparator /> : null}
                {card.relation === "connection" ? <DropdownMenuItem onSelect={() => void actions.disconnect()}><UserMinus aria-hidden="true" /> Disconnect</DropdownMenuItem> : null}
                {can.removeContact ? <DropdownMenuItem onSelect={() => void actions.remove()}><UserMinus aria-hidden="true" /> Remove from your people</DropdownMenuItem> : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}
      {card.invited ? <span className="inline-flex items-center gap-1 text-caption text-muted-foreground"><Check className="size-3.5" aria-hidden="true" /> Invited to connect</span> : null}
    </div>
  );
}
