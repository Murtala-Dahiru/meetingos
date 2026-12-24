"use client";

/**
 * Who is here, who is waiting, and what a host can do about it. The server
 * checks every action again; this only leaves out what would be refused.
 */

import * as React from "react";
import { BadgeCheck, Check, ChevronDown, Hand, Link2, Mic, MicOff, MonitorX, MoreHorizontal, ShieldCheck, UserX, Video, VideoOff } from "lucide-react";
import { useMeetingPerson, useMeetingPhoto } from "@/components/meetings/meeting-people";
import { PersonTrigger } from "@/components/people/person-popover";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Door, doorOf, doorsOf, rulesOf, useCopyLink, WHO } from "@/lib/meetings/share";
import type { HostActionFn, HostInfo } from "@/lib/meetings/use-host-controls";
import type { EngineParticipant } from "@/lib/meetings/use-meeting-engine";
import { cn } from "@/lib/utils";

const isHostRole = (role: string) => role === "host" || role === "cohost";

export function MeetingParticipantsPanel({
  meetingId,
  participants,
  host,
  hasAuthority,
  canShareLink,
  onAction,
}: {
  meetingId: string;
  /** Guests pass on nothing: they came by somebody else's link. */
  canShareLink: boolean;
  participants: EngineParticipant[];
  /** Only for hosts. */
  host: HostInfo | null;
  /** The organizer or an administrator: may name co-hosts. */
  hasAuthority: boolean;
  onAction: HostActionFn;
}) {
  const [query, setQuery] = React.useState("");
  const [removing, setRemoving] = React.useState<EngineParticipant | null>(null);
  const { copied, problem, copy } = useCopyLink(meetingId);
  const wanted = query.trim().toLowerCase();
  const found = participants.filter((person) => person.name.toLowerCase().includes(wanted));
  const hands = found.filter((person) => person.handRaisedAt).sort((a, b) => a.handRaisedAt! - b.handRaisedAt!);
  const others = found
    .filter((person) => !person.handRaisedAt)
    .sort((a, b) => Number(b.isLocal) - Number(a.isLocal) || Number(isHostRole(b.role)) - Number(isHostRole(a.role)) || a.name.localeCompare(b.name));
  const row = (person: EngineParticipant, place?: number) => (
    <PersonRow key={person.identity} person={person} place={place}>
      {host && !person.isLocal ? <PersonMenu person={person} hasAuthority={hasAuthority} onAction={onAction} onRemove={() => setRemoving(person)} /> : null}
    </PersonRow>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {host && host.waiting.length > 0 ? (
        <section aria-label="Waiting room" className="max-h-[45%] shrink-0 overflow-y-auto border-b bg-warning-50 p-3 animate-fade-in">
          <div className="mb-2 flex min-h-8 items-center justify-between">
            <h3 className="text-xs font-semibold text-warning-700">Waiting to join ({host.waiting.length})</h3>
            {host.waiting.length > 1 ? (
              <Button size="sm" variant="outline" onClick={() => onAction("admit-all")}>
                Admit all
              </Button>
            ) : null}
          </div>
          <ul className="space-y-2">
            {host.waiting.map((person) => (
              <li key={person.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium text-foreground">
                  {person.name}
                  {person.guest ? <span className="font-normal text-muted-foreground"> (guest)</span> : null}
                </span>
                <span className="flex shrink-0 gap-1">
                  <Button size="sm" onClick={() => onAction("admit", { admissionId: person.id })} aria-label={`Admit ${person.name}`}>
                    Admit
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onAction("deny", { admissionId: person.id })} aria-label={`Deny ${person.name}`}>
                    Deny
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className={cn("flex shrink-0 flex-wrap gap-2 border-b p-3", !canShareLink && !host && "hidden")}>
        {canShareLink ? (
          <Button variant="outline" className="flex-1" onClick={copy}>
            {copied ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />} {copied ? "Link copied" : "Copy the invite link"}
          </Button>
        ) : null}
        {host ? (
          <Button variant="outline" onClick={() => onAction("mute-all")} disabled={!participants.some((person) => !person.isLocal && person.audioEnabled && !isHostRole(person.role))}>
            Mute all
          </Button>
        ) : null}
        {problem ? <p role="alert" className="w-full text-[13px] text-danger-700">{problem}</p> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {participants.length > 7 || query ? <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find someone" aria-label="Find someone" className="mb-2" /> : null}
        {hands.length > 0 ? (
          <section aria-label="Raised hands" className="mb-1">
            <h3 className="px-2 pb-1 pt-1.5 text-xs font-semibold text-muted-foreground">Raised hands, first come first</h3>
            <ul>{hands.map((person, index) => row(person, index + 1))}</ul>
          </section>
        ) : null}
        <ul aria-label="People in the meeting">{others.map((person) => row(person))}</ul>
        {found.length === 0 ? <p className="px-2 py-6 text-center text-sm text-muted-foreground">Nobody here is called “{query.trim()}”.</p> : null}
      </div>

      {host ? <RoomRules host={host} onAction={onAction} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? "them"} from the meeting?`}
        description={removing?.role === "guest" ? "They are disconnected at once and can't come back from this browser. To keep a guest out for good, lock the meeting or replace its link too." : "They are disconnected at once and can't come back into this meeting."}
        confirmLabel="Remove"
        tone="danger"
        onConfirm={() => {
          if (removing) onAction("remove", { participantId: removing.id });
          setRemoving(null);
        }}
      />
    </div>
  );
}

function PersonRow({ person, place, children }: { person: EngineParticipant; place?: number; children: React.ReactNode }) {
  const photo = useMeetingPhoto(person.id);
  const profile = useMeetingPerson(person.id);
  const facts = [person.role === "host" ? "Host" : person.role === "cohost" ? "Co-host" : person.role === "guest" ? "Guest" : null, person.screenEnabled ? "Sharing their screen" : null].filter(Boolean);
  return (
    <li className="flex min-h-13 items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-surface">
      <Avatar name={person.name} src={photo} className={cn("size-9 shrink-0 text-sm ring-2 ring-transparent transition-shadow duration-(--motion-fast)", person.speaking && "ring-brand-500")} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {profile ? <PersonTrigger person={profile} name={person.name} className="max-w-full truncate align-bottom underline-offset-4 hover:underline">{person.name}</PersonTrigger> : person.name}
          {person.isLocal ? " (you)" : ""}
        </p>
        {facts.length > 0 ? <p className="truncate text-xs text-muted-foreground">{facts.join(", ")}</p> : null}
      </div>
      {place ? <span className="flex shrink-0 items-center gap-1 rounded-full bg-warning-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-warning-700"><Hand className="size-3" aria-hidden="true" /><span className="sr-only">Hand raised, number </span>{place}</span> : null}
      {person.audioEnabled ? <Mic className={cn("size-4 shrink-0", person.speaking ? "text-brand-600" : "text-muted-foreground")} role="img" aria-label="Microphone on" /> : <MicOff className="size-4 shrink-0 text-danger-600" role="img" aria-label="Muted" />}
      {person.videoEnabled ? <Video className="size-4 shrink-0 text-muted-foreground" role="img" aria-label="Camera on" /> : <VideoOff className="size-4 shrink-0 text-subtle-foreground" role="img" aria-label="Camera off" />}
      {children}
    </li>
  );
}

function PersonMenu({ person, hasAuthority, onAction, onRemove }: { person: EngineParticipant; hasAuthority: boolean; onAction: HostActionFn; onRemove: () => void }) {
  const act = (action: string) => () => onAction(action, { participantId: person.id });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${person.name}`}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {person.audioEnabled ? (
          <DropdownMenuItem onSelect={act("mute")}>
            <MicOff aria-hidden="true" /> Mute
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={act("ask-unmute")}>
            <Mic aria-hidden="true" /> Ask to unmute
          </DropdownMenuItem>
        )}
        {person.handRaisedAt ? (
          <DropdownMenuItem onSelect={act("lower-hand")}>
            <Hand aria-hidden="true" /> Lower hand
          </DropdownMenuItem>
        ) : null}
        {person.screenEnabled ? (
          <DropdownMenuItem onSelect={act("stop-share")}>
            <MonitorX aria-hidden="true" /> Stop their screen share
          </DropdownMenuItem>
        ) : null}
        {hasAuthority && person.role === "cohost" ? (
          <DropdownMenuItem onSelect={act("demote")}>
            <BadgeCheck aria-hidden="true" /> Remove as co-host
          </DropdownMenuItem>
        ) : null}
        {hasAuthority && !isHostRole(person.role) && person.role !== "guest" ? (
          <DropdownMenuItem onSelect={act("promote")}>
            <ShieldCheck aria-hidden="true" /> Make co-host
          </DropdownMenuItem>
        ) : null}
        {person.role === "host" ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              <UserX aria-hidden="true" /> Remove from meeting
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RoomRules({ host, onAction }: { host: HostInfo; onAction: HostActionFn }) {
  const { settings, organization } = host;
  const rules: { label: string; on: boolean; toggle: () => void; fixed?: boolean }[] = [
    { label: "Lock the meeting", on: host.locked, toggle: () => onAction(host.locked ? "unlock" : "lock") },
    {
      label: organization.guests ? "Guests without an account" : "Guests are off in your organization",
      fixed: !organization.guests,
      on: settings.guestsAllowed,
      toggle: () => onAction("settings", { guestsAllowed: !settings.guestsAllowed }),
    },
  ];
  const choices = [
    { id: "door", label: "Who can join", value: doorOf(settings) as string, options: doorsOf(organization), pick: (value: string) => onAction("settings", rulesOf(value as Door)) },
    { id: "share", label: "Share a screen", value: settings.screenSharePolicy, options: WHO, pick: (value: string) => onAction("settings", { screenSharePolicy: value }) },
    { id: "chat", label: "Write in the chat", value: settings.chatPolicy, options: WHO, pick: (value: string) => onAction("settings", { chatPolicy: value }) },
  ];
  return (
    <details className="group/rules shrink-0 border-t [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex h-11 cursor-pointer list-none items-center justify-between px-4 text-[13px] font-semibold outline-none hover:bg-surface focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/70">
        Who can do what
        <ChevronDown className="size-4 text-muted-foreground transition-transform duration-(--motion-base) group-open/rules:rotate-180" aria-hidden="true" />
      </summary>
      <fieldset className="px-4 pb-3">
        <legend className="sr-only">Meeting rules</legend>
        {choices.map((choice) => (
          <div key={choice.id} className="flex min-h-11 items-center justify-between gap-3 text-[13px]">
            <label htmlFor={`rule-${choice.id}`} className="shrink-0">{choice.label}</label>
            <Select value={choice.value} onValueChange={choice.pick}>
              <SelectTrigger id={`rule-${choice.id}`} className="w-[11.5rem] min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent>{choice.options.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        ))}
        {rules.map((rule) => {
          const id = `rule-${rule.label.replace(/\W+/g, "-").toLowerCase()}`;
          return (
            <div key={rule.label} className="flex min-h-9 items-center justify-between gap-3 text-[13px] max-md:min-h-11">
              <label htmlFor={id} className="flex-1 cursor-pointer">{rule.label}</label>
              <Switch id={id} checked={rule.on} disabled={rule.fixed} onCheckedChange={rule.toggle} />
            </div>
          );
        })}
      </fieldset>
    </details>
  );
}
