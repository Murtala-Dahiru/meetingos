"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { AppBreadcrumbs } from "@/components/app/app-breadcrumbs";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { personHref, type PersonCard } from "@/lib/people/identity";
import type { Continuity } from "@/lib/server/people/profile";
import { cn } from "@/lib/utils";
import { ContinuityPanel, type ProfileTab } from "./contact-profile";
import { PersonActionBar, type PersonDialog } from "./person-actions";
import { PersonIdentity } from "./person-identity";
import { PersonDialogs, ReachList } from "./person-popover";
import { ProfileCommitmentsTab } from "./profile-commitments-tab";
import { ProfileContextTab, ProfileConversationsTab, ProfileMeetingsTab } from "./profile-sections";
import { ProfileTimelineTab } from "./profile-timeline-tab";
import { linkClass, Quiet, Section, useSection } from "./shared";

const TABS = [["overview", "Overview"], ["activity", "Activity"], ["conversations", "Conversations"], ["meetings", "Meetings"], ["organizations", "Organizations"], ["commitments", "Commitments"], ["context", "Shared context"]] as const;
type Tab = (typeof TABS)[number][0];

/**
 * The page of somebody who is not in the viewer's own people: a colleague, a
 * connection, or a contact a colleague shares. Notes, tags and follow-ups
 * begin once they are added.
 */
export function PersonProfileView({ card, initialTab }: { card: PersonCard; initialTab: ProfileTab }) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = React.useState<Tab>(TABS.some(([id]) => id === initialTab) ? (initialTab as Tab) : "overview");
  const [dialog, setDialog] = React.useState<PersonDialog | null>(null);
  const continuity = useSection<Continuity>(`/api/people/${card.ref}/sections?section=continuity`);
  const contact = { id: card.ref, name: card.name, emailAddress: card.email ?? "" };
  function open(next: string) {
    setTab(next as Tab);
    window.history.replaceState(null, "", `${personHref(card.ref)}${next === "overview" ? "" : `?tab=${next}`}`);
  }
  const addFirst = () => toast({ title: "Add them to your people first", description: "Follow-ups are kept with your own contacts." });

  return (
    <div className="mx-auto w-full max-w-[1400px]">
      <header className="px-4 pb-5 pt-4 sm:px-6 lg:px-8">
        <div className="hidden sm:block"><AppBreadcrumbs /></div>
        <Link href="/people?tab=directory" className={cn("inline-flex items-center gap-1 text-[13px] sm:hidden", linkClass)}><ChevronLeft className="size-4" aria-hidden="true" /> People</Link>
        <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
          <PersonIdentity card={card} heading="h1" />
          <PersonActionBar card={card} onDialog={setDialog} className="shrink-0" />
        </div>
      </header>
      <Tabs value={tab} onValueChange={open}>
        <div className="overflow-x-auto border-b px-4 [scrollbar-width:none] sm:px-6 lg:px-8">
          <TabsList className="border-b-0">{TABS.filter(([id]) => !card.isSelf || id === "overview" || id === "organizations").map(([id, label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}</TabsList>
        </div>
        <div className={cn("grid", !card.isSelf && "lg:grid-cols-[minmax(0,1fr)_20rem]")}>
          <div className="min-w-0 px-4 pb-12 sm:px-6 lg:px-8">
            <TabsContent value="overview" className="space-y-9">
              <Section title="About">
                {card.headline || card.bio ? (
                  <div className="py-3">
                    {card.headline ? <p className="break-words text-body text-foreground">{card.headline}</p> : null}
                    {card.bio ? <p className="mt-1.5 max-w-prose whitespace-pre-line break-words text-body text-muted-foreground">{card.bio}</p> : null}
                  </div>
                ) : <Quiet>{card.isSelf ? <>You haven&apos;t written anything yet. <Link href="/settings/profile" className={linkClass}>Edit your profile</Link></> : `${card.name.split(" ")[0]} hasn't shared an introduction with you.`}</Quiet>}
              </Section>
              <Section title="Contact">{card.email || card.phone || card.location || card.website ? <ReachList card={card} className="py-3" /> : <Quiet>Not shared with you.</Quiet>}</Section>
            </TabsContent>
            <TabsContent value="activity"><ProfileTimelineTab contactId={card.ref} name={card.name} /></TabsContent>
            <TabsContent value="conversations"><ProfileConversationsTab contact={contact} /></TabsContent>
            <TabsContent value="meetings"><ProfileMeetingsTab contact={contact} /></TabsContent>
            <TabsContent value="organizations"><SharedOrganizations card={card} /></TabsContent>
            <TabsContent value="commitments"><ProfileCommitmentsTab contact={contact} onAdd={addFirst} onChanged={continuity.reload} /></TabsContent>
            <TabsContent value="context"><ProfileContextTab contact={contact} /></TabsContent>
          </div>
          {card.isSelf ? null : <ContinuityPanel contactId={card.ref} name={card.name} section={continuity} onOpenTab={open} className={tab === "overview" ? "max-lg:order-first" : "max-lg:hidden"} />}
        </div>
      </Tabs>
      {dialog ? <PersonDialogs card={card} dialog={dialog} onClose={() => { setDialog(null); router.refresh(); }} /> : null}
    </div>
  );
}

/** Workplaces both belong to. Others are not shown: that somebody works elsewhere is theirs to tell. */
export function SharedOrganizations({ card }: { card: PersonCard }) {
  if (card.sharedOrgs.length === 0) return <EmptyState title="No organization in common" description={`Organizations on MeetingOS that you and ${card.name} both belong to appear here.`} />;
  return (
    <Section title={card.isSelf ? "Your organizations" : "You both belong to"}>
      <ul className="divide-y">
        {card.sharedOrgs.map((org) => (
          <li key={org.id} className="py-3">
            <Link href={`/people/workspace/${org.id}`} className={cn("text-body", linkClass)}>{org.name}</Link>
            {org.title || org.teams.length ? <p className="mt-0.5 text-[13px] text-muted-foreground">{[org.title, ...org.teams].filter(Boolean).join(", ")}</p> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}
