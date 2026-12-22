"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import type { DirectoryCard, PeopleOverview } from "@/lib/server/people/directory";
import type { OrganizationCard } from "@/lib/server/people/organizations";
import type { ContactFollowUpEntry } from "@/lib/server/people/followups";
import { PeopleOverview as OverviewView } from "./people-overview";
import { PeopleDirectory, type DirectoryFilterOptions } from "./people-directory";
import { OrganizationsDirectory } from "./organizations-directory";
import { PeopleFollowUps } from "./people-followups";
import { DuplicatesView } from "./duplicates-view";
import { ContactFormDialog } from "./contact-form-dialog";

/**
 * People & Relationships — the sixth primary module.
 * Overview · All People · Organizations · Follow-ups · Duplicates.
 * Contextual sections, no nested navigation.
 */

export type PeopleTab = "overview" | "directory" | "organizations" | "follow-ups" | "duplicates";

export function PeopleModule({
  tab,
  overview,
  directory,
  filterOptions,
  organizations,
  followUps,
  query = "",
}: {
  tab: PeopleTab;
  overview: PeopleOverview;
  directory: DirectoryCard[];
  filterOptions: DirectoryFilterOptions;
  organizations: OrganizationCard[];
  followUps: { open: ContactFollowUpEntry[]; completed: ContactFollowUpEntry[] };
  query?: string;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = React.useState<PeopleTab>(tab);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [search, setSearch] = React.useState(query);

  function switchTab(next: string) {
    setActiveTab(next as PeopleTab);
    const params = new URLSearchParams();
    if (next !== "overview") params.set("tab", next);
    if (next === "directory" && search) params.set("q", search);
    router.replace(`/people${params.size ? `?${params.toString()}` : ""}`, { scroll: false });
  }

  return (
    <PageContainer>
      <PageHeader
        title="People & Relationships"
        description="The people you work with — with the context a contact list never had."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => router.push("/people/import")}>
              Import
            </Button>
            <a
              href="/api/people/export"
              download
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-background px-3 text-[13px] font-medium text-foreground shadow-xs transition-[border-color,box-shadow] hover:border-muted-foreground/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15"
            >
              Export
            </a>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Users aria-hidden="true" />
              New contact
            </Button>
          </div>
        }
      />

      {/* Global search entry — routes to the directory tab */}
      <div className="mt-6 max-w-xl">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = search.trim();
            if (!trimmed) return;
            router.push(`/people?tab=directory&q=${encodeURIComponent(trimmed)}`);
          }}
        >
          <Input
            type="search"
            aria-label="Search people"
            placeholder="Search people, organizations, tags…"
            leadingIcon={<Search />}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </form>
      </div>

      <Tabs value={activeTab} onValueChange={switchTab} className="mt-6">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="directory">All People</TabsTrigger>
          <TabsTrigger value="organizations">Organizations</TabsTrigger>
          <TabsTrigger value="follow-ups">Follow-ups</TabsTrigger>
          <TabsTrigger value="duplicates">
            Duplicates
            {overview.duplicates > 0 ? (
              <Badge variant="warning" size="sm">
                {overview.duplicates}
              </Badge>
            ) : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <OverviewView overview={overview} onAddContact={() => setCreateOpen(true)} />
        </TabsContent>
        <TabsContent value="directory">
          <PeopleDirectory initialContacts={directory} filterOptions={filterOptions} initialQuery={query} />
        </TabsContent>
        <TabsContent value="organizations">
          <OrganizationsDirectory initialOrganizations={organizations} />
        </TabsContent>
        <TabsContent value="follow-ups">
          <PeopleFollowUps initialOpen={followUps.open} initialCompleted={followUps.completed} />
        </TabsContent>
        <TabsContent value="duplicates">
          <DuplicatesView
            onChanged={() => {
              router.refresh();
            }}
          />
        </TabsContent>
      </Tabs>

      <ContactFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        filterOptions={filterOptions}
        onSaved={() => {
          setCreateOpen(false);
          router.refresh();
          const params = new URLSearchParams();
          params.set("tab", "directory");
          if (search.trim()) params.set("q", search.trim());
          router.push(`/people?${params.toString()}`);
        }}
      />
    </PageContainer>
  );
}
