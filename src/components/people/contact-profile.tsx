"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  Building2,
  CalendarPlus,
  Mail,
  MapPin,
  MessageSquarePlus,
  Phone,
  Star,
  Trash2,
  UserRoundPlus,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageContainer } from "@/components/app/page-header";
import { cn } from "@/lib/utils";
import type { ContactProfile } from "@/lib/server/people/profile";
import type { DirectoryFilterOptions } from "./people-directory";
import { ContactAvatar, TagChip, contactOp, formatDateTime, relativeDay } from "./shared";
import { ContactFormDialog } from "./contact-form-dialog";
import { ProfileOverviewTab } from "./profile-overview-tab";
import { ProfileTimelineTab } from "./profile-timeline-tab";
import { ProfileMeetingsTab, ProfileConversationsTab, ProfileContextTab } from "./profile-sections";
import { ProfileCommitmentsTab } from "./profile-commitments-tab";
import { ProfileCopilotTab } from "./profile-copilot-tab";

/**
 * The unified contact profile (Part 4): header + quick actions + contextual
 * tabs (Overview, Activity, Meetings, Conversations, Commitments, Context,
 * Copilot). One person, every authorized connection between you and them.
 */

export type ProfileTab = "overview" | "activity" | "meetings" | "conversations" | "commitments" | "context" | "copilot";

export interface ProfileSectionData {
  meetings: Parameters<typeof ProfileMeetingsTab>[0]["meetings"];
  conversations: Parameters<typeof ProfileConversationsTab>[0]["conversations"];
  commitments: Parameters<typeof ProfileCommitmentsTab>[0]["commitments"];
  context: Parameters<typeof ProfileContextTab>[0]["context"];
}

export function ContactProfileView({
  profile,
  sections,
  filterOptions,
  initialTab,
}: {
  profile: ContactProfile;
  sections: ProfileSectionData;
  filterOptions: DirectoryFilterOptions;
  initialTab?: ProfileTab;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = React.useState<ProfileTab>(initialTab ?? "overview");
  const [editOpen, setEditOpen] = React.useState(false);
  const [followUpOpen, setFollowUpOpen] = React.useState(false);
  const [confirmArchive, setConfirmArchive] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const contact = profile.contact;
  const primaryOrg = profile.affiliations.find((a) => a.endDate === null) ?? null;

  function switchTab(next: string) {
    setTab(next as ProfileTab);
    const params = new URLSearchParams();
    params.set("tab", next);
    router.replace(`/people/${contact.id}?${params.toString()}`, { scroll: false });
  }

  async function op(payload: Record<string, unknown>, successTitle: string) {
    const result = await contactOp(contact.id, payload);
    if (result.ok) {
      toast({ title: successTitle, variant: "success" });
      router.refresh();
    } else {
      toast({ title: "Couldn't apply the change", description: result.message, variant: "danger" });
    }
    return result.ok;
  }

  async function deleteContact() {
    const response = await fetch(`/api/people/${contact.id}`, { method: "DELETE" });
    const data = await response.json();
    if (data.ok) {
      toast({ title: "Contact deleted", description: "Related history stays in its source modules.", variant: "success" });
      router.push("/people?tab=directory");
    } else {
      toast({ title: "Couldn't delete", description: data.message, variant: "danger" });
    }
  }

  return (
    <PageContainer>
      {/* Breadcrumb-ish back link */}
      <Link href="/people" className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        ← People
      </Link>

      {/* Header */}
      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start">
        <ContactAvatar name={contact.name} token={contact.avatarToken} size="xl" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{contact.name}</h1>
            {contact.isStarred ? <Star className="size-4 fill-amber-400 text-amber-400" aria-label="Favorite" /> : null}
            {contact.archived ? (
              <span className="rounded-full border border-border bg-surface px-2 py-0 text-2xs font-medium text-muted-foreground">
                Archived
              </span>
            ) : null}
            {profile.tags.map((tag) => (
              <TagChip key={tag.id} label={tag.label} colorToken={tag.colorToken} />
            ))}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {contact.title || "No title recorded"}
            {primaryOrg ? (
              <>
                {" at "}
                <Link href={`/people/org/${primaryOrg.organizationId}`} className="font-medium text-foreground hover:text-brand-700">
                  {primaryOrg.organizationName}
                </Link>
              </>
            ) : contact.organization ? (
              ` at ${contact.organization}`
            ) : null}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle-foreground">
            <span className="flex items-center gap-1.5">
              <Mail className="size-3" aria-hidden="true" />
              {contact.emailAddress}
              {profile.identities.filter((i) => i.kind === "email" && !i.isPrimary).length > 0 ? (
                <span title={profile.identities.filter((i) => i.kind === "email" && !i.isPrimary).map((i) => i.value).join(", ")}>
                  +{profile.identities.filter((i) => i.kind === "email" && !i.isPrimary).length}
                </span>
              ) : null}
            </span>
            {contact.phone ? (
              <span className="flex items-center gap-1.5">
                <Phone className="size-3" aria-hidden="true" />
                {contact.phone}
              </span>
            ) : null}
            {contact.location ? (
              <span className="flex items-center gap-1.5">
                <MapPin className="size-3" aria-hidden="true" />
                {contact.location}
              </span>
            ) : null}
            <span className="flex items-center gap-1.5">
              <Building2 className="size-3" aria-hidden="true" />
              {profile.stats.meetingsTogether} meeting{profile.stats.meetingsTogether === 1 ? "" : "s"} ·{" "}
              {profile.stats.conversations} thread{profile.stats.conversations === 1 ? "" : "s"} ·{" "}
              {profile.stats.openCommitments} open commitment{profile.stats.openCommitments === 1 ? "" : "s"}
            </span>
          </div>

          {/* Quick actions — all connected to existing modules */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => router.push(`/inbox?compose=1&to=${encodeURIComponent(contact.emailAddress)}`)}
            >
              <Mail aria-hidden="true" />
              Message
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                router.push(
                  `/calendar?new=1&with=${encodeURIComponent(contact.emailAddress)}&title=${encodeURIComponent(`Meeting with ${contact.name}`)}`,
                )
              }
            >
              <CalendarPlus aria-hidden="true" />
              Schedule
            </Button>
            <Button size="sm" variant="outline" onClick={() => router.push("/meetings")}>
              <Video aria-hidden="true" />
              Start meeting
            </Button>
            <Button size="sm" variant="outline" onClick={() => setFollowUpOpen(true)}>
              <UserRoundPlus aria-hidden="true" />
              Follow-up
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditOpen(true)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={contact.isStarred ? "Remove from favorites" : "Add to favorites"}
              onClick={() => void op({ op: "star", value: !contact.isStarred }, contact.isStarred ? "Removed from favorites" : "Added to favorites")}
            >
              <Star className={cn(contact.isStarred && "fill-amber-400 text-amber-400")} aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setConfirmArchive(true)}
              aria-label={contact.archived ? "Restore contact" : "Archive contact"}
            >
              {contact.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
              <span className="hidden sm:inline">{contact.archived ? "Restore" : "Archive"}</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-danger-600 hover:text-danger-700"
              onClick={() => setConfirmDelete(true)}
              aria-label="Delete contact permanently"
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* Continuity panel — objective signals only */}
        <Card className="w-full shrink-0 sm:w-64">
          <CardContent className="pt-5">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-subtle-foreground">Continuity</h2>
            <dl className="mt-3 space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Last interaction</dt>
                <dd className="font-medium text-foreground">
                  {profile.lastInteraction ? relativeDay(profile.lastInteraction.at) : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Next meeting</dt>
                <dd className="font-medium text-foreground">
                  {profile.nextMeeting ? relativeDay(profile.nextMeeting.startUtc) : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Open commitments</dt>
                <dd className="font-medium text-foreground">{profile.stats.openCommitments}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Follow-ups</dt>
                <dd className="font-medium text-foreground">{profile.continuity.openFollowUps}</dd>
              </div>
            </dl>
            {profile.nextMeeting && (
              <div className="mt-3 border-t border-border pt-3">
                <p className="text-xs text-muted-foreground">Next up</p>
                <p className="mt-0.5 text-sm font-medium text-foreground">{profile.nextMeeting.title}</p>
                <p className="text-xs text-subtle-foreground">{formatDateTime(profile.nextMeeting.startUtc)}</p>
                {profile.nextMeeting.meetingRecordId ? (
                  <Link
                    href={`/meetings/${profile.nextMeeting.meetingRecordId}`}
                    className="mt-1 inline-block text-xs font-medium text-brand-700 hover:underline"
                  >
                    Open workspace →
                  </Link>
                ) : null}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <Tabs value={tab} onValueChange={switchTab} className="mt-8">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="meetings">Meetings</TabsTrigger>
          <TabsTrigger value="conversations">Conversations</TabsTrigger>
          <TabsTrigger value="commitments">
            Commitments
            {profile.stats.openCommitments > 0 ? (
              <span className="rounded-full bg-brand-100 px-1.5 text-2xs font-semibold text-brand-700">
                {profile.stats.openCommitments}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="context">Shared context</TabsTrigger>
          <TabsTrigger value="copilot">Copilot</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <ProfileOverviewTab profile={profile} onChanged={() => router.refresh()} />
        </TabsContent>
        <TabsContent value="activity">
          <ProfileTimelineTab contactId={contact.id} contactName={contact.name} />
        </TabsContent>
        <TabsContent value="meetings">
          <ProfileMeetingsTab meetings={sections.meetings} contactName={contact.name} />
        </TabsContent>
        <TabsContent value="conversations">
          <ProfileConversationsTab conversations={sections.conversations} contactName={contact.name} />
        </TabsContent>
        <TabsContent value="commitments">
          <ProfileCommitmentsTab
            commitments={sections.commitments}
            contactId={contact.id}
            onChanged={() => router.refresh()}
          />
        </TabsContent>
        <TabsContent value="context">
          <ProfileContextTab context={sections.context} />
        </TabsContent>
        <TabsContent value="copilot">
          <ProfileCopilotTab profile={profile} />
        </TabsContent>
      </Tabs>

      <ContactFormDialog open={editOpen} onOpenChange={setEditOpen} filterOptions={filterOptions} profile={profile} onSaved={() => setEditOpen(false)} />
      <FollowUpDialog open={followUpOpen} onOpenChange={setFollowUpOpen} contact={profile} onSaved={() => setFollowUpOpen(false)} />

      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={contact.archived ? "Restore this contact?" : "Archive this contact?"}
        description={
          contact.archived
            ? "The contact returns to your directory with all its history."
            : "The contact leaves the directory but keeps all history. Restore any time from the Archived filter."
        }
        confirmLabel={contact.archived ? "Restore" : "Archive"}
        onConfirm={async () => {
          await op({ op: "archive", value: !contact.archived }, contact.archived ? "Contact restored" : "Contact archived");
          setConfirmArchive(false);
        }}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this contact permanently?"
        description="The contact record, identities, notes and tags are removed. Meetings, emails and actions stay in their source modules — only the person record is deleted."
        confirmLabel="Delete forever"
        tone="danger"
        onConfirm={async () => {
          setConfirmDelete(false);
          await deleteContact();
        }}
      />
    </PageContainer>
  );
}

/* ─── Follow-up dialog (canonical FollowUp record with contact link) ────── */

function FollowUpDialog({
  open,
  onOpenChange,
  contact,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contact: ContactProfile;
  onSaved: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = React.useState("");
  const [detail, setDetail] = React.useState("");
  const [dueAt, setDueAt] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (busy || !title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await contactOp(contact.contact.id, {
        op: "add-follow-up",
        title: title.trim(),
        detail: detail.trim() || undefined,
        dueAt: dueAt ? new Date(dueAt).toISOString() : null,
      });
      if (!result.ok) {
        setError(result.message ?? "The follow-up couldn't be saved.");
        return;
      }
      toast({ title: "Follow-up added", description: "It also appears in your Home priorities.", variant: "success" });
      onSaved();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquarePlus className="size-4 text-brand-500" aria-hidden="true" />
            Follow up with {contact.contact.name}
          </DialogTitle>
          <DialogDescription>
            Creates the same follow-up record your Home priorities use — nothing separate.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="What needs doing" htmlFor="followup-title" required>
            <Input
              id="followup-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Send the revised timeline"
              maxLength={200}
            />
          </Field>
          <Field label="Detail" htmlFor="followup-detail">
            <Input id="followup-detail" value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Optional context" maxLength={2000} />
          </Field>
          <Field label="Due" htmlFor="followup-due" description="Due follow-ups notify through your existing notification bell.">
            <Input id="followup-due" type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          </Field>
          {error && <p className="text-sm text-danger-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !title.trim()}>
            {busy ? "Saving…" : "Add follow-up"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
