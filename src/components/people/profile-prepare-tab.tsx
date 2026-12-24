"use client";

import * as React from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { CopilotChat } from "@/components/intelligence/copilot-chat";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Brief } from "@/lib/server/people/profile";
import { cn } from "@/lib/utils";
import { Loaded } from "./profile-sections";
import { Day, linkClass, Quiet, Section, send, useSection } from "./shared";

/** Before you meet: what the records say first, then what the assistant can add. */
export function ProfilePrepareTab({ contact }: { contact: { id: string; name: string } }) {
  const section = useSection<Brief>(`/api/people/${contact.id}/sections?section=prepare`);
  const first = contact.name.split(" ")[0]!;
  return (
    <div className="space-y-10">
      <Loaded section={section}>{(brief) => <BriefView brief={brief} first={first} />}</Loaded>
      <Summary contactId={contact.id} />
      <Ask contact={contact} first={first} />
    </div>
  );
}

function BriefView({ brief, first }: { brief: Brief; first: string }) {
  const line = "py-2.5 text-body text-foreground";
  const row = (key: string, href: string | null, text: string, end: React.ReactNode, sub?: string) => (
    <li key={key} className={line}>
      <div className="flex items-baseline justify-between gap-4">
        {href ? <Link href={href} className={cn("min-w-0 break-words", linkClass)}>{text}</Link> : <span className="min-w-0 break-words">{text}</span>}
        <span className="shrink-0 text-caption text-muted-foreground">{end}</span>
      </div>
      {sub ? <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{sub}</p> : null}
    </li>
  );
  const owed = (item: Brief["mine"][number]) => row(item.key, item.href, item.title, item.dueAt ? <span className={cn(item.overdue && "font-medium text-danger-700")}>{item.overdue ? "Overdue, " : "Due "}<Day iso={item.dueAt} /></span> : null, item.source === "Follow-up" ? undefined : item.source);
  const empty = !brief.nextMeeting && brief.topics.length + brief.mine.length + brief.theirs.length + brief.confirmed.length + brief.unconfirmed.length + brief.recentThreads.length + brief.recentMeetings.length === 0;
  if (empty) return <Quiet>There is nothing on record with {first} yet, so there is nothing to prepare from.</Quiet>;
  return (
    <div className="space-y-9">
      {brief.nextMeeting ? (
        <p className="text-body text-foreground">
          You meet next <Day iso={brief.nextMeeting.startUtc} time className="font-medium" /> for <Link href={brief.nextMeeting.href} className={linkClass}>{brief.nextMeeting.title}</Link>.
        </p>
      ) : null}
      {brief.topics.length > 0 ? <Section title="Worth raising"><ul className="divide-y">{brief.topics.map((item) => row(item.key, item.href, item.text, null, item.reason))}</ul></Section> : null}
      <div className="grid gap-x-10 gap-y-9 xl:grid-cols-2">
        <Section title="You owe">{brief.mine.length === 0 ? <Quiet>Nothing.</Quiet> : <ul className="divide-y">{brief.mine.map(owed)}</ul>}</Section>
        <Section title={`${first} owes`}>{brief.theirs.length === 0 ? <Quiet>Nothing.</Quiet> : <ul className="divide-y">{brief.theirs.map(owed)}</ul>}</Section>
      </div>
      {brief.confirmed.length > 0 ? <Section title="Decided">{<ul className="divide-y">{brief.confirmed.map((item) => row(item.id, `/meetings/${item.meetingId}?tab=decisions`, item.title, <Day iso={item.at} />, item.outcome || item.meetingTitle))}</ul>}</Section> : null}
      {brief.unconfirmed.length > 0 ? (
        <Section title="Not decided yet"><ul className="divide-y">{brief.unconfirmed.map((item) => row(item.id, `/meetings/${item.meetingId}?tab=decisions`, item.title, <Badge size="sm" variant="warning">{item.status.replace(/-/g, " ")}</Badge>, item.meetingTitle))}</ul></Section>
      ) : null}
      {brief.recentMeetings.length + brief.recentThreads.length > 0 ? (
        <Section title="Recently">
          <ul className="divide-y">
            {[...brief.recentMeetings.map((item) => ({ key: item.href + item.at, href: item.href, title: item.title, at: item.at, sub: undefined as string | undefined })), ...brief.recentThreads.map((item) => ({ key: item.id, href: `/inbox?c=${item.id}`, title: item.subject || "(no subject)", at: item.at, sub: item.snippet }))]
              .sort((a, b) => b.at.localeCompare(a.at))
              .map((item) => row(item.key, item.href, item.title, <Day iso={item.at} />, item.sub))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function Summary({ contactId }: { contactId: string }) {
  const [state, setState] = React.useState<{ text: string | null; message: string | null; citations: { ref: string; title: string; url: string | null }[] } | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function write() {
    setBusy(true);
    const result = await send<{ briefing: string | null; message: string | null; citations?: { ref: string; title: string; url: string | null }[] }>("/api/ai/people/brief", { body: { contactId } });
    setState(result.ok ? { text: result.briefing, message: result.message, citations: result.citations ?? [] } : { text: null, message: result.message, citations: [] });
    setBusy(false);
  }
  return (
    <Section title="Written summary" action={<Button size="xs" variant="ghost" loading={busy} onClick={() => void write()}><Sparkles aria-hidden="true" /> {state?.text ? "Write again" : "Write one"}</Button>}>
      {state?.text ? (
        <div className="py-4">
          <p className="max-w-[70ch] whitespace-pre-line text-body leading-6 text-foreground">{state.text}</p>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">{state.citations.map((item) => <li key={item.ref}>[{item.ref}] {item.url ? <Link href={item.url} className={linkClass}>{item.title}</Link> : item.title}</li>)}</ul>
          <p className="mt-3 text-caption text-muted-foreground">Written by the assistant from the records above. Check it before you rely on it.</p>
        </div>
      ) : (
        <Quiet>{state?.message ?? "The assistant can turn the records above into a short text with sources. Your notes are not used."}</Quiet>
      )}
    </Section>
  );
}

function Ask({ contact, first }: { contact: { id: string; name: string }; first: string }) {
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  return (
    <Section title={`Ask about ${first}`}>
      <div className="mt-4 flex h-[30rem] flex-col overflow-hidden rounded-xl border">
        <CopilotChat
          compact
          context={{ contextType: "people", contextId: contact.id, label: contact.name }}
          conversationId={conversationId}
          onConversationIdChange={setConversationId}
          suggestions={[`What did ${first} and I last discuss?`, `What is still open between ${first} and me?`, `Draft a follow-up to ${first}`]}
        />
      </div>
    </Section>
  );
}
