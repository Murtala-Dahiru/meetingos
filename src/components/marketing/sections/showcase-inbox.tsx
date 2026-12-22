import Link from "next/link";
import {
  ArrowRight,
  Check,
  Mail,
  MessageSquare,
  Search,
  Sparkles,
} from "lucide-react";
import { SectionShell } from "@/components/marketing/section";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { routes } from "@/lib/routes";

const bullets = [
  "Gmail, Outlook, and Slack conversations in one triage queue",
  "AI summaries for the long threads you don't have time to reread",
  "Reply drafts in your voice, one click from sent",
  "Follow-ups that resurface themselves until they're done",
];

const threads = [
  {
    channel: "mail",
    sender: "Priya Nair",
    subject: "Re: Q1 roadmap review",
    snippet: "Thanks for the recap — one open question on the rollout sequence…",
    time: "9:12 AM",
    unread: true,
    badge: null,
  },
  {
    channel: "chat",
    sender: "Jordan Ellis · #product",
    subject: "Workspace shell screenshots",
    snippet: "Posted the new navigation shots — sidebar collapse feels right…",
    time: "8:47 AM",
    unread: true,
    badge: null,
  },
  {
    channel: "mail",
    sender: "Alex Kimura",
    subject: "Intro to the Acme team",
    snippet: "Happy to make the intro — send over a short brief and I'll…",
    time: "Yesterday",
    unread: false,
    badge: "Follow up",
  },
  {
    channel: "chat",
    sender: "Design crew thread",
    subject: "12 messages · summarized",
    snippet: "Aligned on the light-first interface; deferred dark mode to next quarter…",
    time: "Yesterday",
    unread: false,
    badge: "AI summary",
  },
];

function ChannelIcon({ channel }: { channel: "mail" | "chat" }) {
  const Icon = channel === "mail" ? Mail : MessageSquare;
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-[6px] border bg-background text-subtle-foreground">
      <Icon className="size-3" aria-hidden="true" />
    </span>
  );
}

function InboxPreview() {
  return (
    <div className="rounded-2xl border bg-surface p-2 shadow-xl">
      <div className="overflow-hidden rounded-xl border bg-background text-left" aria-hidden="true">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <div className="flex items-center gap-1 rounded-lg border bg-surface p-0.5">
            <span className="rounded-[7px] bg-background px-2.5 py-1 text-2xs font-semibold text-foreground shadow-xs">
              All
            </span>
            <span className="px-2.5 py-1 text-2xs font-medium text-muted-foreground">Email</span>
            <span className="px-2.5 py-1 text-2xs font-medium text-muted-foreground">Chat</span>
          </div>
          <span className="ml-auto flex items-center gap-2 rounded-lg border bg-surface px-2.5 py-1.5 text-2xs text-subtle-foreground">
            <Search className="size-3" aria-hidden="true" />
            Filter…
          </span>
          <Badge variant="brand" size="sm" className="shrink-0">
            Preview
          </Badge>
        </div>

        <ul className="divide-y">
          {threads.map((thread) => (
            <li
              key={thread.subject}
              className={
                "flex items-start gap-3 px-4 py-3.5 " +
                (thread.unread ? "bg-brand-50/40" : "")
              }
            >
              <Avatar name={thread.sender} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <ChannelIcon channel={thread.channel as "mail" | "chat"} />
                  <p className="truncate text-xs font-semibold text-foreground">{thread.sender}</p>
                  <span className="ml-auto shrink-0 text-2xs text-subtle-foreground">
                    {thread.time}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs font-medium text-foreground">
                  {thread.subject}
                </p>
                <p className="mt-0.5 truncate text-2xs leading-relaxed text-muted-foreground">
                  {thread.snippet}
                </p>
                {thread.badge ? (
                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-brand-100 bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700">
                    {thread.badge === "AI summary" ? (
                      <Sparkles className="size-2.5" aria-hidden="true" />
                    ) : null}
                    {thread.badge}
                  </span>
                ) : null}
              </div>
              {thread.unread ? (
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand-600" />
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function InboxShowcase() {
  return (
    <SectionShell id="inbox">
      <div className="grid items-center gap-12 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-brand-600">
            Universal Inbox
          </p>
          <h2 className="mt-3 text-display-sm font-semibold tracking-tight text-foreground sm:text-display-md">
            One inbox for every conversation
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            Stop living in five tabs. MeetingOS folds email and chat into a single triage flow —
            and pairs every thread with the meetings and people it belongs to.
          </p>
          <ul className="mt-6 space-y-3">
            {bullets.map((bullet) => (
              <li key={bullet} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                  <Check className="size-3" strokeWidth={3} aria-hidden="true" />
                </span>
                <span className="text-sm leading-relaxed text-foreground">{bullet}</span>
              </li>
            ))}
          </ul>
          <Link
            href={routes.app.inbox}
            className="mt-7 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:rounded-md"
          >
            Explore the inbox
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <InboxPreview />
      </div>
    </SectionShell>
  );
}
