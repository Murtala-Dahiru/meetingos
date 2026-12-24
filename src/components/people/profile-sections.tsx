"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarPlus, ChevronDown, ExternalLink, FileText, Mail, Paperclip, Repeat, Search } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import type { ContactMeetings, ContactThread, SharedContext } from "@/lib/server/people/profile";
import { cn } from "@/lib/utils";
import { composeHref, scheduleHref } from "./people-directory";
import { Day, linkClass, ListSkeleton, Quiet, Section, useSection } from "./shared";

type Person = { id: string; name: string; emailAddress: string };

/** A section that failed, is loading, or can be shown. */
export function Loaded<T>({ section, children }: { section: ReturnType<typeof useSection<T>>; children: (data: T) => React.ReactNode }) {
  if (section.data) {
    return (
      <div aria-busy={section.loading} className={cn("transition-opacity", section.loading && "opacity-60")}>
        {section.error ? <p role="alert" className="mb-4 text-[13px] text-danger-700">{section.error} <button type="button" onClick={section.reload} className="font-medium underline underline-offset-4">Try again</button></p> : null}
        {children(section.data)}
      </div>
    );
  }
  return section.error ? <ErrorState title="Couldn't load this" description={section.error} onRetry={section.reload} /> : <ListSkeleton />;
}

export function ProfileMeetingsTab({ contact }: { contact: Person }) {
  const [page, setPage] = React.useState(1);
  const section = useSection<ContactMeetings>(`/api/people/${contact.id}/sections?section=meetings&page=${page}`);
  const schedule = <Link href={scheduleHref(contact)} className={buttonVariants({ size: "sm", variant: "outline" })}><CalendarPlus aria-hidden="true" /> Schedule a meeting</Link>;
  return (
    <Loaded section={section}>
      {(data) =>
        data.upcoming.length + data.past.length === 0 ? (
          <EmptyState title={`No meetings with ${contact.name}`} description="Meetings you are both invited to appear here." actions={schedule} />
        ) : (
          <div className="space-y-9">
            <Section title="Upcoming">
              {data.upcoming.length === 0 ? <Quiet>Nothing planned.</Quiet> : (
                <ul className="divide-y">
                  {data.upcoming.map((meeting) => (
                    <li key={meeting.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2"><Link href={meeting.href} className={cn("min-w-0 truncate text-body", linkClass)}>{meeting.title}</Link>{meeting.isRecurring ? <Repeat className="size-3.5 shrink-0 text-subtle-foreground" aria-label="Repeats" /> : null}</p>
                        <Day iso={meeting.startUtc} time className="text-caption text-muted-foreground" />
                      </div>
                      {meeting.meetingRecordId ? <Link href={`/meetings/${meeting.meetingRecordId}?tab=agenda`} className={buttonVariants({ size: "xs", variant: "ghost" })}>Agenda</Link> : null}
                      {meeting.joinHref ? <Link href={meeting.joinHref} {...(meeting.joinHref.startsWith("/") ? {} : { target: "_blank", rel: "noreferrer" })} className={buttonVariants({ size: "xs", variant: "outline" })}>Join</Link> : null}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <Section title="Past">
              {data.past.length === 0 ? <Quiet>None yet.</Quiet> : (
                <ul className="divide-y">
                  {data.past.map((meeting) => (
                    <li key={meeting.key} className="relative flex gap-4 py-3 transition-colors hover:bg-surface sm:px-2">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2"><Link href={meeting.href} className={cn("min-w-0 truncate text-body after:absolute after:inset-0", linkClass)}>{meeting.title}</Link>{meeting.recurring ? <Repeat className="size-3.5 shrink-0 text-subtle-foreground" aria-label="Repeats" /> : null}</p>
                        {meeting.purpose ? <p className="line-clamp-1 text-[13px] text-muted-foreground">{meeting.purpose}</p> : null}
                        {meeting.meetingId ? (
                          <p className="relative z-10 mt-0.5 flex w-fit flex-wrap gap-x-3 text-caption text-muted-foreground">
                            {meeting.decisions > 0 ? <Link href={`/meetings/${meeting.meetingId}?tab=decisions`} className={linkClass}>{meeting.decisions} {meeting.decisions === 1 ? "decision" : "decisions"}</Link> : null}
                            {meeting.openActions > 0 ? <Link href={`/meetings/${meeting.meetingId}?tab=actions`} className={linkClass}>{meeting.openActions} open {meeting.openActions === 1 ? "action" : "actions"}</Link> : null}
                            {meeting.reviewed ? <span>Outcome reviewed</span> : null}
                          </p>
                        ) : null}
                      </div>
                      <Day iso={meeting.startUtc} time className="shrink-0 text-caption tabular-nums text-muted-foreground" />
                    </li>
                  ))}
                </ul>
              )}
              {data.morePast ? <div className="pt-4 text-center"><Button size="sm" variant="outline" loading={section.loading} onClick={() => setPage(page + 1)}>Show earlier</Button></div> : null}
            </Section>
            {schedule}
          </div>
        )
      }
    </Loaded>
  );
}

interface Threads { threads: ContactThread[]; more: boolean }

export function ProfileConversationsTab({ contact }: { contact: Person }) {
  const [text, setText] = React.useState("");
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState<string | null>(null);
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setQ(text.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  const section = useSection<Threads>(`/api/people/${contact.id}/sections?section=conversations&page=${page}&q=${encodeURIComponent(q)}`);
  const write = <Link href={composeHref(contact.emailAddress)} className={buttonVariants({ size: "sm", variant: "outline" })}><Mail aria-hidden="true" /> New message</Link>;
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1 sm:max-w-80"><Input type="search" aria-label={`Search conversations with ${contact.name}`} placeholder="Search these conversations" leadingIcon={<Search />} value={text} onChange={(event) => setText(event.target.value)} /></div>
        {write}
      </div>
      <Loaded section={section}>
        {(data) =>
          data.threads.length === 0 ? (
            <EmptyState title={q ? "No matches" : `No conversations with ${contact.name}`} description={q ? "Try another word." : "Mail between you in the accounts you connected appears here."} />
          ) : (
            <>
              <ul className="divide-y border-t">
                {data.threads.map((thread) => {
                  const shown = open === thread.id;
                  return (
                    <li key={thread.id}>
                      <div className="flex items-start gap-2 py-3">
                        <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? null : thread.id)} className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                          <ChevronDown className={cn("mt-1 size-4 shrink-0 text-subtle-foreground transition-transform", !shown && "-rotate-90")} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className={cn("flex items-center gap-2 text-body text-foreground", !thread.isRead && "font-semibold")}><span className="truncate">{thread.subject || "(no subject)"}</span>{thread.messageCount > 1 ? <span className="text-caption font-normal tabular-nums text-muted-foreground">{thread.messageCount}</span> : null}{thread.hasAttachments ? <Paperclip className="size-3.5 shrink-0 text-subtle-foreground" aria-label="Has attachments" /> : null}</span>
                            <span className="block truncate text-[13px] text-muted-foreground">{thread.snippet}</span>
                          </span>
                        </button>
                        <Day iso={thread.lastMessageAt} className="shrink-0 pt-0.5 text-caption text-muted-foreground" />
                      </div>
                      {shown ? <ThreadPreview contactId={contact.id} threadId={thread.id} /> : null}
                    </li>
                  );
                })}
              </ul>
              {page > 1 || data.more ? (
                <nav aria-label="Pages" className="mt-4 flex justify-end gap-2">
                  <Button size="sm" variant="outline" disabled={section.loading || page === 1} onClick={() => setPage(page - 1)}>Newer</Button>
                  <Button size="sm" variant="outline" disabled={section.loading || !data.more} onClick={() => setPage(page + 1)}>Older</Button>
                </nav>
              ) : null}
            </>
          )
        }
      </Loaded>
    </div>
  );
}

function ThreadPreview({ contactId, threadId }: { contactId: string; threadId: string }) {
  const section = useSection<{ id: string; from: string; sentAt: string; text: string }[]>(`/api/people/${contactId}/sections?section=thread&thread=${threadId}`);
  return (
    <div className="mb-4 ml-6 rounded-lg border bg-surface p-4">
      <Loaded section={section}>
        {(messages) => (
          <ul className="space-y-4">
            {messages.map((message) => (
              <li key={message.id}>
                <p className="flex justify-between gap-3 text-caption text-muted-foreground"><span className="truncate font-medium text-foreground">{message.from}</span><Day iso={message.sentAt} time /></p>
                <p className="mt-1 line-clamp-6 whitespace-pre-line break-words text-[13px] leading-5 text-foreground">{message.text || "(no text)"}</p>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      <Link href={`/inbox?c=${threadId}`} className={cn(buttonVariants({ size: "xs", variant: "outline" }), "mt-4")}>Open and reply in Inbox</Link>
    </div>
  );
}

export function ProfileContextTab({ contact }: { contact: Person }) {
  const section = useSection<SharedContext>(`/api/people/${contact.id}/sections?section=context`);
  const Origin = ({ item }: { item: { meetingId: string; meetingTitle: string; at: string } }) => (
    <p className="mt-0.5 flex gap-x-2 text-caption text-muted-foreground"><span className="truncate">{item.meetingTitle}</span><Day iso={item.at} /></p>
  );
  return (
    <Loaded section={section}>
      {({ decisions, documents, notes }) =>
        decisions.length + documents.length + notes.length === 0 ? (
          <EmptyState title="Nothing shared yet" description={`Decisions, documents and notes from meetings with ${contact.name} appear here, if you can open the meeting.`} />
        ) : (
          <div className="space-y-9">
            <Section title="Decisions">
              {decisions.length === 0 ? <Quiet>None confirmed.</Quiet> : <ul className="divide-y">{decisions.map((item) => <li key={item.id} className="py-3"><Link href={`/meetings/${item.meetingId}?tab=decisions`} className={cn("text-body", linkClass)}>{item.title}</Link>{item.outcome ? <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{item.outcome}</p> : null}<Origin item={item} /></li>)}</ul>}
            </Section>
            <Section title="Documents">
              {documents.length === 0 ? <Quiet>None.</Quiet> : <ul className="divide-y">{documents.map((item) => { const Icon = item.kind === "link" ? ExternalLink : FileText; return <li key={item.id} className="flex gap-3 py-3"><Icon className="mt-1 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" /><div className="min-w-0"><Link href={`/meetings/${item.meetingId}?tab=documents`} className={cn("break-words text-body", linkClass)}>{item.name}</Link><Origin item={item} /></div></li>; })}</ul>}
            </Section>
            <Section title="Shared meeting notes">
              {notes.length === 0 ? <Quiet>None.</Quiet> : <ul className="divide-y">{notes.map((item) => <li key={item.meetingId} className="py-3"><Link href={`/meetings/${item.meetingId}?tab=notes`} className={cn("line-clamp-2 text-body font-normal leading-6", linkClass)}>{item.excerpt}</Link><Origin item={item} /></li>)}</ul>}
            </Section>
          </div>
        )
      }
    </Loaded>
  );
}
