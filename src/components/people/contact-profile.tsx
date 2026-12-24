"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, BadgeCheck, CalendarPlus, ChevronLeft, Combine, Handshake, ListPlus, Mail, MapPin, MessagesSquare, MoreHorizontal, Pencil, Phone, Share2, Star, Trash2, Unlink, UserMinus, Video } from "lucide-react";
import { useChat, useWatch } from "@/components/communicate/chat-provider";
import { PRESENCE_LABEL } from "@/components/communicate/shared";
import { AppBreadcrumbs } from "@/components/app/app-breadcrumbs";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import type { PersonCard } from "@/lib/people/identity";
import type { ContactProfile, Continuity } from "@/lib/server/people/profile";
import { cn } from "@/lib/utils";
import { ContactFormDialog } from "./contact-form-dialog";
import { FollowUpDialog } from "./follow-ups";
import { MergePicker } from "./merge-dialog";
import { ConnectDialog } from "./invite-dialogs";
import { usePersonActions } from "./person-actions";
import { PersonFace } from "./person-identity";
import { RolesSection } from "./profile-overview-tab";
import { refreshPeople } from "./person-store";
import { SharedOrganizations } from "./person-profile";
import { ShareDialog } from "./share-dialog";
import { composeHref, scheduleHref } from "./people-directory";
import { ProfileCommitmentsTab } from "./profile-commitments-tab";
import { ProfileOverviewTab } from "./profile-overview-tab";
import { ProfilePrepareTab } from "./profile-prepare-tab";
import { ProfileContextTab, ProfileConversationsTab, ProfileMeetingsTab } from "./profile-sections";
import { ProfileTimelineTab } from "./profile-timeline-tab";
import { contactOp, Day, linkClass, send, TagChip, TextLink, useSection } from "./shared";

export const PROFILE_TABS = [
  ["overview", "Overview"],
  ["activity", "Activity"],
  ["meetings", "Meetings"],
  ["conversations", "Conversations"],
  ["organizations", "Organizations"],
  ["commitments", "Commitments"],
  ["context", "Shared context"],
  ["prepare", "Prepare"],
] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number][0];

/** One person: who they are, what happened between you, and what is open. */
export function ContactProfileView({ profile, card, initialTab }: { profile: ContactProfile; card: PersonCard; initialTab: ProfileTab }) {
  const router = useRouter();
  const { toast } = useToast();
  const { contact, affiliations, tags } = profile;
  const [tab, setTab] = React.useState<ProfileTab>(initialTab);
  // A link to another tab of the same person arrives as a new initialTab.
  const [linked, setLinked] = React.useState(initialTab);
  if (linked !== initialTab) {
    setLinked(initialTab);
    setTab(initialTab);
  }
  const [dialog, setDialog] = React.useState<"edit" | "follow-up" | "delete" | "merge" | "share" | "connect" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const actions = usePersonActions(card);
  const presence = useChat((chat) => (card.userId ? chat.presence[card.userId]?.state : undefined));
  useWatch(card.userId ? [card.userId] : []);
  const continuity = useSection<Continuity>(`/api/people/${contact.id}/sections?section=continuity`);
  const role = affiliations.find((item) => item.isPrimary && !item.endDate);
  const close = () => setDialog(null);
  const changed = () => {
    router.refresh();
    continuity.reload();
  };

  function open(next: string) {
    setTab(next as ProfileTab);
    window.history.replaceState(null, "", `/people/${contact.id}${next === "overview" ? "" : `?tab=${next}`}`);
  }

  async function op(body: Record<string, unknown>, title: string, undo?: Record<string, unknown>) {
    const result = await contactOp(contact.id, body);
    toast(result.ok ? { title, variant: "success", ...(undo ? { action: { label: "Undo", onClick: () => void op(undo, "Undone") } } : {}) } : { title: "That didn't work", description: result.message, variant: "danger" });
    router.refresh();
  }

  async function unlink() {
    const result = await send("/api/people/links", { body: { contactId: contact.id, person: `u_${card.userId}`, linked: false } });
    toast(result.ok ? { title: "Account unlinked", description: `${contact.name} stays in your people.`, variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    refreshPeople();
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    const result = await send(`/api/people/${contact.id}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) return toast({ title: "Couldn't delete", description: result.message, variant: "danger" });
    toast({ title: `${contact.name} deleted`, variant: "success" });
    router.push("/people?tab=directory");
  }

  const otherEmails = profile.identities.filter((item) => item.kind === "email" && !item.isMain).length;

  return (
    <div className="mx-auto w-full max-w-[1400px]">
      <header className="px-4 pb-5 pt-4 sm:px-6 lg:px-8">
        <div className="hidden sm:block"><AppBreadcrumbs /></div>
        <Link href="/people?tab=directory" className={cn("inline-flex items-center gap-1 text-[13px] sm:hidden", linkClass)}><ChevronLeft className="size-4" aria-hidden="true" /> People</Link>
        <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
          <div className="flex min-w-0 items-start gap-4">
            <PersonFace name={contact.name} photo={card.photo} avatarToken={contact.avatarToken} userId={card.userId} size="xl" />
            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <h1 className="min-w-0 break-words text-title-2 font-semibold text-foreground">{contact.name}</h1>
                {card.verified ? <span title="Verified account" className="inline-flex shrink-0"><BadgeCheck role="img" aria-label="Verified account" className="size-[18px] text-brand-700" strokeWidth={1.8} /></span> : null}
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-pressed={contact.isStarred}
                  aria-label={contact.isStarred ? "Remove from favorites" : "Add to favorites"}
                  onClick={() => void op({ op: "star", value: !contact.isStarred }, contact.isStarred ? "Removed from favorites" : "Added to favorites")}
                >
                  <Star aria-hidden="true" className={cn(contact.isStarred && "fill-warning-500 text-warning-500")} />
                </Button>
              </div>
              {card.kind === "account" ? <p className="break-words text-[13px] text-muted-foreground">{[card.handle ? `@${card.handle}` : null, card.name !== contact.name ? `${card.name} on MeetingOS` : null, card.preferredName ? `goes by ${card.preferredName}` : null, card.relation === "connection" ? "Connected" : card.relation === "colleague" ? "Colleague" : null, presence ? PRESENCE_LABEL[presence] : null].filter(Boolean).join(", ")}</p> : null}
              {contact.title || contact.organization ? (
                <p className="mt-0.5 break-words text-body text-muted-foreground">
                  {contact.title}
                  {contact.title && contact.organization ? ", " : ""}
                  {role ? <Link href={`/people/org/${role.organizationId}`} className={linkClass}>{role.organizationName}</Link> : contact.organization}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Mail className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-all">{contact.emailAddress}</span>
                  {otherEmails > 0 ? <span className="whitespace-nowrap">and {otherEmails} more</span> : null}
                </span>
                {contact.phone ? <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1.5 hover:text-foreground"><Phone className="size-3.5" aria-hidden="true" />{contact.phone}</a> : null}
                {contact.location ? <span className="inline-flex items-center gap-1.5"><MapPin className="size-3.5" aria-hidden="true" />{contact.location}</span> : null}
              </div>
              {tags.length > 0 ? <div className="mt-2.5 flex flex-wrap gap-1.5">{tags.map((tag) => <Link key={tag.id} href={`/people?tab=directory&tag=${tag.id}`} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"><TagChip label={tag.label} colorToken={tag.colorToken} /></Link>)}</div> : null}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:[&>a>svg]:hidden max-sm:[&>button:not([aria-label])>svg]:hidden">
            <Link href={composeHref(contact.emailAddress)} className={cn(buttonVariants({ size: "sm" }))}><Mail aria-hidden="true" /> Email</Link>
            {card.can.chat ? <Button size="sm" variant="outline" loading={actions.busy === "chat"} disabled={actions.busy !== null} onClick={() => void actions.chat()}>{actions.busy === "chat" ? null : <MessagesSquare aria-hidden="true" />} Message</Button> : null}
            {card.can.chat ? <Button size="sm" variant="outline" loading={actions.busy === "call"} disabled={actions.busy !== null || actions.inCall} onClick={() => void actions.chat(true)}>{actions.busy === "call" ? null : <Phone aria-hidden="true" />} Call</Button> : null}
            <Link href={scheduleHref(contact)} className={cn(buttonVariants({ size: "sm", variant: "outline" }))}><CalendarPlus aria-hidden="true" /> Schedule</Link>
            <Button size="sm" variant="outline" onClick={() => setDialog("follow-up")}><ListPlus aria-hidden="true" /> Follow up</Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="icon-sm" variant="outline" aria-label="More actions" loading={busy || actions.busy === "meet"}>{busy || actions.busy === "meet" ? null : <MoreHorizontal aria-hidden="true" />}</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => void actions.meet()}><Video aria-hidden="true" /> Start a meeting now</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => open("conversations")}><MessagesSquare aria-hidden="true" /> View conversations</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDialog("edit")}><Pencil aria-hidden="true" /> Edit details</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("share")}><Share2 aria-hidden="true" /> Share with an organization</DropdownMenuItem>
                {card.can.connect ? <DropdownMenuItem onSelect={() => setDialog("connect")}><Handshake aria-hidden="true" /> Invite to connect</DropdownMenuItem> : null}
                {card.relation === "connection" ? <DropdownMenuItem onSelect={() => void actions.disconnect()}><UserMinus aria-hidden="true" /> Disconnect</DropdownMenuItem> : null}
                {card.kind === "account" && card.userId ? <DropdownMenuItem onSelect={() => void unlink()}><Unlink aria-hidden="true" /> This isn&apos;t their account</DropdownMenuItem> : null}
                {contact.archived ? null : <DropdownMenuItem onSelect={() => setDialog("merge")}><Combine aria-hidden="true" /> Merge with someone</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => void op({ op: "archive", value: !contact.archived }, contact.archived ? "Restored" : "Archived", { op: "archive", value: contact.archived })}>
                  {contact.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />} {contact.archived ? "Restore" : "Archive"}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {contact.archived ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-surface px-4 py-2.5 text-[13px] text-muted-foreground">
            This person is archived and hidden from your lists.
            <Button size="xs" variant="outline" onClick={() => void op({ op: "archive", value: false }, "Restored")}>Restore</Button>
          </div>
        ) : null}
      </header>

      <Tabs value={tab} onValueChange={open}>
        <div className="overflow-x-auto border-b px-4 [scrollbar-width:none] sm:px-6 lg:px-8">
          <TabsList className="border-b-0">
            {PROFILE_TABS.map(([id, label]) => (
              <TabsTrigger key={id} value={id}>
                {label}
                {id === "commitments" && continuity.data?.openCommitments ? <span className="text-caption tabular-nums text-muted-foreground">{continuity.data.openCommitments}</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 px-4 pb-12 sm:px-6 lg:px-8">
            <TabsContent value="overview"><ProfileOverviewTab profile={profile} card={card} onEdit={() => setDialog("edit")} /></TabsContent>
            <TabsContent value="activity"><ProfileTimelineTab contactId={contact.id} name={contact.name} /></TabsContent>
            <TabsContent value="meetings"><ProfileMeetingsTab contact={contact} /></TabsContent>
            <TabsContent value="conversations"><ProfileConversationsTab contact={contact} /></TabsContent>
            <TabsContent value="organizations" className="space-y-9">{card.kind === "account" ? <SharedOrganizations card={card} /> : null}<RolesSection profile={profile} /></TabsContent>
            <TabsContent value="commitments"><ProfileCommitmentsTab contact={contact} onAdd={() => setDialog("follow-up")} onChanged={continuity.reload} /></TabsContent>
            <TabsContent value="context"><ProfileContextTab contact={contact} /></TabsContent>
            <TabsContent value="prepare"><ProfilePrepareTab contact={contact} /></TabsContent>
          </div>
          <ContinuityPanel contactId={contact.id} name={contact.name} section={continuity} onOpenTab={open} className={tab === "overview" ? "max-lg:order-first" : "max-lg:hidden"} />
        </div>
      </Tabs>

      {dialog === "edit" ? <ContactFormDialog profile={profile} onClose={close} onSaved={changed} /> : null}
      {dialog === "follow-up" ? (
        <FollowUpDialog
          contact={contact}
          onClose={close}
          onSaved={() => {
            toast({ title: "Follow-up added", variant: "success", action: { label: "View", onClick: () => open("commitments") } });
            changed();
          }}
        />
      ) : null}
      {dialog === "share" ? <ShareDialog contactId={contact.id} name={contact.name} onClose={close} /> : null}
      {dialog === "connect" ? <ConnectDialog person={card.ref} name={contact.name} email={contact.emailAddress} onClose={close} onDone={() => router.refresh()} /> : null}
      {dialog === "merge" ? <MergePicker contact={contact} onClose={close} /> : null}
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(value) => (value ? undefined : close())}
        title={`Delete ${contact.name}?`}
        description="The details, notes and tags you recorded are deleted and can't be brought back. Mail and meetings stay where they are. If they write again, a new entry appears. Archive instead to keep everything."
        confirmLabel="Delete for good"
        tone="danger"
        loading={busy}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

export function ContinuityPanel({ contactId, name, section, onOpenTab, className }: { contactId: string; name: string; section: ReturnType<typeof useSection<Continuity>>; onOpenTab: (tab: string) => void; className: string }) {
  const { data, error, reload } = section;
  const rowClass = "flex items-baseline justify-between gap-4 py-2 text-[13px]";
  return (
    <aside aria-label="At a glance" className={cn("px-4 pb-2 pt-4 sm:px-6 lg:border-l lg:py-6", className)}>
      {error && !data ? (
        <div className="text-[13px] text-muted-foreground">
          <p>{error}</p>
          <Button size="xs" variant="outline" className="mt-2" onClick={reload}>Try again</Button>
        </div>
      ) : !data ? (
        <div role="status" aria-label="Loading" className="space-y-3">{[60, 80, 50, 70].map((width) => <span key={width} className="block h-3.5 animate-pulse rounded bg-surface-strong" style={{ width: `${width}%` }} />)}</div>
      ) : (
        <>
          <dl className="divide-y">
            <div className={rowClass}>
              <dt className="shrink-0 text-muted-foreground">Last contact</dt>
              <dd className="min-w-0 text-right">{data.lastInteraction ? <TextLink href={data.lastInteraction.href} title={data.lastInteraction.title}><Day iso={data.lastInteraction.at} /></TextLink> : <span className="text-muted-foreground">None yet</span>}</dd>
            </div>
            <div className={rowClass}>
              <dt className="shrink-0 text-muted-foreground">Next meeting</dt>
              <dd className="min-w-0 text-right">{data.nextMeeting ? <TextLink href={data.nextMeeting.href} title={data.nextMeeting.title}><Day iso={data.nextMeeting.startUtc} time /></TextLink> : <span className="text-muted-foreground">None planned</span>}</dd>
            </div>
            <div className={rowClass}>
              <dt className="shrink-0 text-muted-foreground">Open between you</dt>
              <dd>
                <button type="button" onClick={() => onOpenTab("commitments")} className={cn("text-[13px]", linkClass)}>
                  {data.openCommitments === 0 ? "Nothing" : data.openCommitments}
                  {data.overdueCommitments > 0 ? <span className="text-danger-700">, {data.overdueCommitments} overdue</span> : null}
                </button>
              </dd>
            </div>
          </dl>
          {data.insights.length > 0 ? (
            <section aria-label="From your records" className="mt-6">
              <h2 className="text-[13px] font-semibold text-foreground">From your records</h2>
              <ul className="mt-2 space-y-2.5">
                {data.insights.map((item) => (
                  <li key={item.key} className="text-[13px] leading-5 text-foreground">
                    {item.text} {item.href ? <TextLink href={item.href} className="font-normal text-muted-foreground underline">{item.source}</TextLink> : <span className="text-muted-foreground">{item.source}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {data.suggestions.length > 0 ? (
            <section aria-label="Worth doing" className="mt-6">
              <h2 className="text-[13px] font-semibold text-foreground">Worth doing</h2>
              <ul className="mt-2 space-y-3">
                {data.suggestions.map((item) => {
                  const own = item.href.startsWith(`/people/${contactId}?tab=`) ? item.href.split("tab=")[1]! : null;
                  return (
                    <li key={item.key} className="rounded-lg border p-3">
                      <p className="break-words text-[13px] font-medium leading-5 text-foreground">{item.title}</p>
                      <p className="mt-0.5 text-caption leading-[18px] text-muted-foreground">{item.reason}</p>
                      {own ? <Button size="xs" variant="outline" className="mt-2" onClick={() => onOpenTab(own)}>{item.action}</Button> : <Link href={item.href} className={cn(buttonVariants({ size: "xs", variant: "outline" }), "mt-2")}>{item.action}</Link>}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-caption leading-[18px] text-muted-foreground">Taken from your mail, meetings and follow-ups. Nothing is sent to {name.split(" ")[0]} unless you send it.</p>
            </section>
          ) : null}
        </>
      )}
    </aside>
  );
}
