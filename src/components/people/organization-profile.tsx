"use client";

import Link from "next/link";
import { Building2, CalendarClock, Gavel, Globe, ListTodo, Mail, MapPin, Phone } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageContainer } from "@/components/app/page-header";
import type { OrganizationProfile } from "@/lib/server/people/organizations";
import { ContactAvatar, OrgAvatar, formatDateTime, relativeDay } from "./shared";
import { cn } from "@/lib/utils";

/**
 * Organization profile (Part 6) — the professional entity, its people
 * (current + former affiliations), and history assembled from authorized
 * sources only. An organization of contacts is never a MeetingOS tenant.
 */
export function OrganizationProfileView({ profile }: { profile: OrganizationProfile }) {
  const org = profile.organization;
  const current = profile.people.filter((p) => p.isCurrent);
  const former = profile.people.filter((p) => !p.isCurrent);

  return (
    <PageContainer>
      <Link href="/people?tab=organizations" className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        ← Organizations
      </Link>

      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start">
        <OrgAvatar name={org.name} token={org.logoToken} className="size-16 rounded-2xl text-xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{org.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {org.industry || "Industry not set"}
            {org.location ? ` · ${org.location}` : ""}
            {` · ${current.length} current contact${current.length === 1 ? "" : "s"}`}
          </p>
          {org.description ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{org.description}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle-foreground">
            {org.website ? (
              <a href={org.website} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 hover:text-brand-700">
                <Globe className="size-3" aria-hidden="true" />
                {org.website.replace(/^https?:\/\//, "")}
              </a>
            ) : null}
            {org.email ? (
              <span className="flex items-center gap-1.5">
                <Mail className="size-3" aria-hidden="true" />
                {org.email}
              </span>
            ) : null}
            {org.phone ? (
              <span className="flex items-center gap-1.5">
                <Phone className="size-3" aria-hidden="true" />
                {org.phone}
              </span>
            ) : null}
            {org.location ? (
              <span className="flex items-center gap-1.5">
                <MapPin className="size-3" aria-hidden="true" />
                {org.location}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        {/* People */}
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Building2 className="size-4 text-muted-foreground" aria-hidden="true" />
              People
            </h2>
            {profile.people.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No contacts affiliated yet.</p>
            ) : (
              <ul className="mt-3 divide-y">
                {[...current, ...former].map((person) => (
                  <li key={person.id} className="flex items-center gap-3 py-2.5">
                    <ContactAvatar name={person.name} token={person.avatarToken} size="sm" />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/people/${person.id}`}
                        className="truncate text-sm font-medium text-foreground hover:text-brand-700"
                      >
                        {person.name}
                      </Link>
                      <p className="truncate text-xs text-subtle-foreground">
                        {person.affiliationTitle || person.title || person.emailAddress}
                        {` · ${person.isCurrent ? "current" : "former"}`}
                        {person.isPrimary ? " · primary" : ""}
                      </p>
                    </div>
                    {person.lastInteractionAt ? (
                      <span className="shrink-0 text-xs text-subtle-foreground">{relativeDay(person.lastInteractionAt)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {former.length > 0 && (
              <p className="mt-2 text-xs text-subtle-foreground">
                Former affiliations are kept — history does not disappear when someone changes roles.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Upcoming meetings */}
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <CalendarClock className="size-4 text-muted-foreground" aria-hidden="true" />
              Upcoming meetings
            </h2>
            {profile.upcomingMeetings.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">Nothing scheduled with people at this organization.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {profile.upcomingMeetings.map((meeting) => (
                  <li key={meeting.id} className="flex items-center gap-3">
                    <span className="w-14 shrink-0 text-xs font-medium text-brand-700">{relativeDay(meeting.startUtc)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{meeting.title}</p>
                      <p className="truncate text-xs text-subtle-foreground">{formatDateTime(meeting.startUtc)}</p>
                    </div>
                    {meeting.meetingRecordId ? (
                      <Link href={`/meetings/${meeting.meetingRecordId}`} className="shrink-0 text-xs font-medium text-brand-700 hover:underline">
                        Open →
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* History + commitments */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Gavel className="size-4 text-muted-foreground" aria-hidden="true" />
              Recent decisions & actions
            </h2>
            {profile.recentActivity.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">
                Decisions and actions from meetings involving people at this organization will appear here.
              </p>
            ) : (
              <ul className="mt-3 divide-y">
                {profile.recentActivity.map((entry, index) => (
                  <li key={`${entry.kind}-${entry.at}-${index}`} className="flex items-center gap-3 py-2.5">
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-2 py-0 text-2xs font-medium",
                        entry.kind === "decision"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-brand-100 bg-brand-50 text-brand-700",
                      )}
                    >
                      {entry.kind === "decision" ? "Decision" : "Action"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-foreground">{entry.title}</p>
                      <p className="truncate text-xs text-subtle-foreground">
                        {entry.personName ? `${entry.personName} · ` : ""}
                        {relativeDay(entry.at)}
                      </p>
                    </div>
                    {entry.meetingRecordId ? (
                      <Link href={`/meetings/${entry.meetingRecordId}`} className="shrink-0 text-xs font-medium text-brand-700 hover:underline">
                        Open →
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ListTodo className="size-4 text-muted-foreground" aria-hidden="true" />
              Open commitments
            </h2>
            {profile.openCommitments.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No open actions from meetings with this organization.</p>
            ) : (
              <ul className="mt-3 divide-y">
                {profile.openCommitments.map((commitment, index) => (
                  <li key={index} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-foreground">{commitment.title}</p>
                      <p className="truncate text-xs text-subtle-foreground">
                        {commitment.ownerName}
                        {commitment.dueAt ? ` · due ${relativeDay(commitment.dueAt)}` : ""}
                        {` · ${commitment.status}`}
                      </p>
                    </div>
                    {commitment.meetingRecordId ? (
                      <Link href={`/meetings/${commitment.meetingRecordId}?tab=actions`} className="shrink-0 text-xs font-medium text-brand-700 hover:underline">
                        Open →
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {org.notes ? (
        <Card className="mt-6">
          <CardContent className="pt-5">
            <h2 className="text-sm font-semibold text-foreground">Notes</h2>
            <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{org.notes}</p>
          </CardContent>
        </Card>
      ) : null}

      {profile.people.length === 0 && profile.upcomingMeetings.length === 0 && profile.recentActivity.length === 0 ? (
        <div className="mt-8">
          <EmptyState
            icon={Building2}
            title="An empty organization so far"
            description="Affiliate contacts with this organization and its meetings, decisions and commitments will assemble here automatically."
          />
        </div>
      ) : null}
    </PageContainer>
  );
}
