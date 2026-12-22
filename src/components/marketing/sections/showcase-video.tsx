import Link from "next/link";
import {
  ArrowRight,
  Captions,
  Check,
  Hand,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  Video as VideoIcon,
} from "lucide-react";
import { SectionShell } from "@/components/marketing/section";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { routes } from "@/lib/routes";

const bullets = [
  "Native video meetings — no plugins, no borrowed meeting links",
  "Agenda, shared notes, and transcript docked beside the stage",
  "Recording and AI recap captured automatically, ready for Memory",
  "The same workspace on desktop and mobile"
];

const participants = [
  { name: "Maya Chen", muted: false },
  { name: "Jordan Ellis", muted: true },
  { name: "Priya Nair", muted: false },
  { name: "Sam Rivera", muted: false },
];

const darkControl =
  "flex size-9 items-center justify-center rounded-lg bg-white/10 text-inverse-foreground";

function VideoPreview() {
  return (
    <div className="rounded-2xl border bg-surface p-2 shadow-xl">
      <div
        className="overflow-hidden rounded-xl border border-inverse bg-inverse text-left"
        aria-hidden="true"
      >
        {/* Meeting header */}
        <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
          <p className="truncate text-xs font-medium text-inverse-foreground">
            Product sync — roadmap review
          </p>
          <span className="hidden shrink-0 rounded-md border border-white/10 px-1.5 py-0.5 text-[10px] font-medium text-inverse-muted-foreground sm:block">
            9:30–10:15
          </span>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-danger-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            Live
          </span>
          <Badge variant="brand" size="sm" className="shrink-0">
            Preview
          </Badge>
        </div>

        {/* Stage */}
        <div className="grid grid-cols-2 gap-2 p-3">
          {participants.map((participant) => (
            <div
              key={participant.name}
              className="relative flex aspect-video items-center justify-center rounded-lg bg-slate-800"
            >
              <Avatar name={participant.name} size="lg" className="border-white/10 bg-brand-900/60 text-brand-200" />
              <span className="absolute bottom-2 left-2 truncate rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-medium text-white/90">
                {participant.name}
              </span>
              <span className="absolute right-2 top-2 flex size-5 items-center justify-center rounded-md bg-black/40 text-white/70">
                {participant.muted ? (
                  <MicOff className="size-3" aria-hidden="true" />
                ) : (
                  <Mic className="size-3" aria-hidden="true" />
                )}
              </span>
            </div>
          ))}
        </div>

        {/* Control bar */}
        <div className="flex items-center justify-center gap-2 border-t border-white/10 px-4 py-3">
          <span className={darkControl}>
            <Mic className="size-4" aria-hidden="true" />
          </span>
          <span className={darkControl}>
            <VideoIcon className="size-4" aria-hidden="true" />
          </span>
          <span className={darkControl}>
            <MonitorUp className="size-4" aria-hidden="true" />
          </span>
          <span className={`${darkControl} hidden sm:flex`}>
            <Captions className="size-4" aria-hidden="true" />
          </span>
          <span className={`${darkControl} hidden sm:flex`}>
            <Hand className="size-4" aria-hidden="true" />
          </span>
          <span className="ml-2 flex h-9 items-center gap-1.5 rounded-lg bg-danger-600 px-3.5 text-xs font-semibold text-white">
            <Phone className="size-3.5" aria-hidden="true" />
            Leave
          </span>
        </div>
      </div>
    </div>
  );
}

export function VideoShowcase() {
  return (
    <SectionShell id="meetings" tone="muted">
      <div className="grid items-center gap-12 lg:grid-cols-2">
        <div className="order-2 lg:order-1">
          <VideoPreview />
        </div>
        <div className="order-1 lg:order-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-brand-600">
            Meetings & Video
          </p>
          <h2 className="mt-3 text-display-sm font-semibold tracking-tight text-foreground sm:text-display-md">
            Meet like you&apos;re in the same room — and the same context
          </h2>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            MeetingOS meetings are native to the workspace. The agenda is there before you join,
            notes and transcript live beside the stage, and the recap writes itself into Memory
            when you leave.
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
            href={routes.app.meetingWorkspace("preview")}
            className="mt-7 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 transition-colors hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:rounded-md"
          >
            See the meeting workspace
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </SectionShell>
  );
}
