import {
  Bell,
  Brain,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Circle,
  House,
  Inbox,
  Search,
  Users,
  Video,
} from "lucide-react";
import { LogoMark } from "@/components/shared/logo";
import { Avatar, AvatarGroup } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Kbd } from "@/components/ui/kbd";

/**
 * The hero product preview — a faithful miniature of the MeetingOS workspace,
 * composed from real design-system parts. It is illustrative by design:
 * non-interactive and hidden from assistive technology, with an honest
 * "Preview" badge. The real, working app lives at /home.
 */

const miniNav = [
  { icon: House, label: "Home", active: true },
  { icon: Inbox, label: "Inbox", count: 3 },
  { icon: CalendarDays, label: "Calendar" },
  { icon: Video, label: "Meetings" },
  { icon: Brain, label: "Memory" },
  { icon: Users, label: "People" },
];

const fakePrimaryButton =
  "inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-2.5 py-1.5 text-2xs font-semibold text-white shadow-xs";

export function WorkspacePreview() {
  return (
    <div className="rounded-2xl border bg-surface p-2 shadow-xl">
      <div
        className="overflow-hidden rounded-xl border bg-background text-left"
        aria-hidden="true"
        // Preview is decorative; the interactive app is one click away.
      >
        {/* Window chrome */}
        <div className="flex items-center gap-3 border-b bg-surface/70 px-4 py-2.5">
          <div className="flex gap-1.5">
            <span className="size-2 rounded-full bg-border-strong" />
            <span className="size-2 rounded-full bg-border-strong" />
            <span className="size-2 rounded-full bg-border-strong" />
          </div>
          <div className="mx-auto hidden h-6 w-full max-w-56 items-center justify-center rounded-md border bg-background text-2xs text-subtle-foreground sm:flex">
            app.meetingos.com/home
          </div>
          <Badge variant="brand" size="sm" className="ml-auto shrink-0">
            Preview
          </Badge>
        </div>

        <div className="grid sm:grid-cols-[13.5rem_1fr]">
          {/* Mini sidebar */}
          <div className="hidden flex-col border-r bg-surface/50 p-3 sm:flex">
            <div className="flex items-center gap-2 px-1.5 pb-3">
              <LogoMark className="size-4" />
              <span className="text-xs font-semibold tracking-tight text-foreground">
                Meeting<span className="text-brand-600">OS</span>
              </span>
              <span className="ml-auto rounded-md border bg-background px-1.5 py-0.5 text-2xs font-medium text-subtle-foreground">
                Acme
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              {miniNav.map((item) => (
                <span
                  key={item.label}
                  className={
                    "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-xs font-medium " +
                    (item.active
                      ? "bg-brand-50 text-brand-700"
                      : "text-muted-foreground")
                  }
                >
                  <item.icon className="size-3.5" aria-hidden="true" />
                  {item.label}
                  {item.count ? (
                    <span className="ml-auto rounded-full bg-brand-600 px-1.5 text-2xs font-semibold leading-4 text-white">
                      {item.count}
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
            <div className="mt-auto flex items-center gap-2.5 border-t pt-3">
              <Avatar name="Maya Chen" size="xs" />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-foreground">Maya Chen</p>
                <p className="truncate text-2xs text-subtle-foreground">Personal + Acme</p>
              </div>
            </div>
          </div>

          {/* Main column */}
          <div className="min-w-0">
            {/* Top bar */}
            <div className="flex items-center gap-3 border-b px-4 py-2.5">
              <p className="truncate text-xs font-medium text-muted-foreground">
                Home <span className="mx-1 text-border-strong">/</span> Today
              </p>
              <div className="ml-auto flex items-center gap-2">
                <span className="hidden items-center gap-2 rounded-lg border bg-surface px-2.5 py-1 text-2xs text-subtle-foreground md:inline-flex">
                  <Search className="size-3" aria-hidden="true" />
                  Search
                  <span className="ml-6 flex gap-0.5">
                    <Kbd className="h-4 min-w-4 border-border-strong/60 px-1 text-[9px]">⌘K</Kbd>
                  </span>
                </span>
                <span className="relative">
                  <Bell className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-brand-500" />
                </span>
                <Avatar name="Maya Chen" size="xs" />
              </div>
            </div>

            {/* Content */}
            <div className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-base font-semibold tracking-tight text-foreground">
                    Good morning, Maya
                  </p>
                  <p className="mt-0.5 text-2xs text-subtle-foreground">
                    Thursday, November 14 · 3 meetings · 5 follow-ups
                  </p>
                </div>
                <span className={fakePrimaryButton}>
                  <Video className="size-3" aria-hidden="true" />
                  Start a meeting
                </span>
              </div>

              <div className="mt-4 grid gap-3 lg:grid-cols-[1.5fr_1fr]">
                {/* Agenda card */}
                <div className="rounded-xl border bg-background p-4 shadow-xs">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-foreground">Up next</p>
                    <span className="text-2xs font-medium text-brand-600">2 more today</span>
                  </div>
                  <div className="mt-3 flex items-center gap-3 rounded-lg border border-brand-100 bg-brand-50/50 p-3">
                    <div className="w-12 shrink-0">
                      <p className="text-xs font-semibold text-foreground">9:30</p>
                      <p className="text-2xs text-subtle-foreground">45 min</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-foreground">
                        Product sync — roadmap review
                      </p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <AvatarGroup>
                          <Avatar name="Maya Chen" size="xs" />
                          <Avatar name="Jordan Ellis" size="xs" />
                          <Avatar name="Priya Nair" size="xs" />
                        </AvatarGroup>
                        <span className="text-2xs text-subtle-foreground">+3</span>
                      </div>
                    </div>
                    <span className={fakePrimaryButton}>Join</span>
                  </div>
                  <div className="mt-2 flex items-center gap-3 rounded-lg border p-3 opacity-60">
                    <div className="w-12 shrink-0">
                      <p className="text-xs font-semibold text-foreground">11:00</p>
                      <p className="text-2xs text-subtle-foreground">30 min</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-foreground">
                        Design critique — workspace shell
                      </p>
                      <p className="mt-0.5 text-2xs text-subtle-foreground">
                        Agenda drafted · 4 attendees
                      </p>
                    </div>
                    <ChevronRight className="size-3.5 text-subtle-foreground" aria-hidden="true" />
                  </div>
                </div>

                {/* AI recap card */}
                <div className="rounded-xl border bg-background p-4 shadow-xs">
                  <div className="flex items-center gap-2">
                    <span className="flex size-6 items-center justify-center rounded-md border bg-brand-50 text-brand-600">
                      <Brain className="size-3.5" aria-hidden="true" />
                    </span>
                    <p className="text-xs font-semibold text-foreground">AI recap</p>
                    <span className="ml-auto text-2xs text-subtle-foreground">Yesterday</span>
                  </div>
                  <p className="mt-2.5 text-2xs leading-relaxed text-muted-foreground">
                    The team aligned on the phased rollout, deferred the pricing page to next
                    week, and asked for a shorter onboarding flow.
                  </p>
                  <div className="mt-3 space-y-1.5">
                    <span className="flex items-start gap-2 text-2xs text-foreground">
                      <CheckCircle2 className="mt-px size-3 shrink-0 text-success-600" aria-hidden="true" />
                      Share revised rollout timeline
                    </span>
                    <span className="flex items-start gap-2 text-foreground/80 text-2xs">
                      <Circle className="mt-px size-3 shrink-0 text-border-strong" aria-hidden="true" />
                      Draft shorter onboarding for review
                    </span>
                  </div>
                  <p className="mt-3 border-t pt-2.5 text-2xs font-medium text-brand-600">
                    Open in Memory →
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
