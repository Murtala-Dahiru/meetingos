"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Captions,
  Hand,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  Video,
  VideoOff,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

const previewParticipants = [
  { name: "Maya Chen", role: "Host", muted: false },
  { name: "Jordan Ellis", role: "Presenter", muted: true },
  { name: "Priya Nair", role: "Participant", muted: false },
  { name: "Sam Rivera", role: "Participant", muted: false },
];

const soon = (what: string) => ({
  title: `${what} arrives with the Meetings module`,
  description: "This preview shows the workspace design — the video engine ships next.",
  variant: "info" as const,
});

/**
 * The contextual Meeting Workspace — a clearly-labeled interactive preview.
 * Controls toggle real local state; everything server-side is honestly marked.
 */
export function MeetingWorkspacePreview() {
  const router = useRouter();
  const { toast } = useToast();
  const [micOn, setMicOn] = React.useState(true);
  const [cameraOn, setCameraOn] = React.useState(true);
  const [leaveOpen, setLeaveOpen] = React.useState(false);
  const [notes, setNotes] = React.useState("");

  return (
    <div className="flex h-[calc(100svh-3rem-1px)] flex-col">
      {/* Meeting header */}
      <div className="flex flex-wrap items-center gap-3 border-b bg-background px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => router.push(routes.app.meetings)}>
            ← All meetings
          </Button>
          <p className="truncate text-sm font-semibold text-foreground">
            Product sync — roadmap review
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Badge variant="danger">
            <span className="mr-0.5 size-1.5 rounded-full bg-danger-600" aria-hidden="true" />
            Preview
          </Badge>
          <span className="hidden text-xs text-subtle-foreground sm:block">
            Interactive controls work locally
          </span>
        </div>
      </div>

      {/* Context strip */}
      <div className="border-b border-info-200 bg-info-50 px-4 py-2.5 sm:px-6">
        <p className="text-xs leading-relaxed text-info-700">
          You&apos;re exploring the Meeting Workspace preview. Video, chat sync, and recording arrive
          with the Meetings module — mic and camera toggles below are live.
        </p>
      </div>

      {/* Stage + side panel */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Stage */}
        <div className="flex min-h-0 flex-1 flex-col bg-inverse">
          <div className="grid flex-1 grid-cols-2 content-center gap-2 p-3 sm:gap-3 sm:p-5">
            {previewParticipants.map((participant) => (
              <div
                key={participant.name}
                className="relative flex aspect-video items-center justify-center rounded-xl bg-slate-800"
                aria-hidden="true"
              >
                {cameraOn || participant !== previewParticipants[0] ? (
                  <Avatar
                    name={participant.name}
                    size="lg"
                    className="border-white/10 bg-brand-900/60 text-brand-200"
                  />
                ) : (
                  <span className="text-xs font-medium text-inverse-muted-foreground">
                    Camera off
                  </span>
                )}
                <span className="absolute bottom-2 left-2 rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-medium text-white/90">
                  {participant.name} · {participant.role}
                </span>
                <span className="absolute right-2 top-2 flex size-5 items-center justify-center rounded-md bg-black/40 text-white/70">
                  {participant.muted ? (
                    <MicOff className="size-3" />
                  ) : (
                    <Mic className="size-3" />
                  )}
                </span>
              </div>
            ))}
          </div>

          {/* Control bar */}
          <div className="flex items-center justify-center gap-2 border-t border-white/10 px-4 py-3.5">
            <button
              type="button"
              onClick={() => setMicOn((on) => !on)}
              aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
              aria-pressed={!micOn}
              className={cn(
                "flex size-10 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
                micOn
                  ? "bg-white/10 text-inverse-foreground hover:bg-white/20"
                  : "bg-danger-600 text-white hover:bg-danger-700",
              )}
            >
              {micOn ? (
                <Mic className="size-4.5" aria-hidden="true" />
              ) : (
                <MicOff className="size-4.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setCameraOn((on) => !on)}
              aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
              aria-pressed={!cameraOn}
              className={cn(
                "flex size-10 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
                cameraOn
                  ? "bg-white/10 text-inverse-foreground hover:bg-white/20"
                  : "bg-danger-600 text-white hover:bg-danger-700",
              )}
            >
              {cameraOn ? (
                <Video className="size-4.5" aria-hidden="true" />
              ) : (
                <VideoOff className="size-4.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => toast(soon("Screen share"))}
              aria-label="Share screen"
              className="flex size-10 items-center justify-center rounded-lg bg-white/10 text-inverse-foreground transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <MonitorUp className="size-4.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => toast(soon("Captions"))}
              aria-label="Toggle captions"
              className="hidden size-10 items-center justify-center rounded-lg bg-white/10 text-inverse-foreground transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:flex"
            >
              <Captions className="size-4.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => toast(soon("Raise hand"))}
              aria-label="Raise hand"
              className="hidden size-10 items-center justify-center rounded-lg bg-white/10 text-inverse-foreground transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:flex"
            >
              <Hand className="size-4.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setLeaveOpen(true)}
              className="ml-2 flex h-10 items-center gap-2 rounded-lg bg-danger-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-danger-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <Phone className="size-4" aria-hidden="true" />
              Leave
            </button>
          </div>
        </div>

        {/* Side panel */}
        <div className="w-full shrink-0 border-t bg-background lg:w-88 lg:border-l lg:border-t-0">
          <Tabs defaultValue="participants" className="flex h-full flex-col">
            <div className="border-b px-4 pt-2">
              <TabsList className="w-full justify-start">
                <TabsTrigger value="chat">Chat</TabsTrigger>
                <TabsTrigger value="participants">Participants</TabsTrigger>
                <TabsTrigger value="notes">Notes</TabsTrigger>
                <TabsTrigger value="transcript">Transcript</TabsTrigger>
              </TabsList>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <TabsContent value="chat" className="mt-0 p-4">
                <EmptyState
                  size="sm"
                  icon={Captions}
                  title="Chat arrives with the Meetings module"
                  description="Messages, reactions, and links shared in the call will flow here."
                />
                <input
                  disabled
                  placeholder="Chat is read-only in this preview"
                  className="mt-4 w-full cursor-not-allowed rounded-lg border bg-surface px-3 py-2 text-sm text-subtle-foreground"
                  aria-label="Message composer (unavailable in preview)"
                />
              </TabsContent>
              <TabsContent value="participants" className="mt-0 p-4">
                <ul className="space-y-1">
                  {previewParticipants.map((participant) => (
                    <li
                      key={participant.name}
                      className="flex items-center gap-3 rounded-lg border bg-background p-3 shadow-xs"
                    >
                      <Avatar name={participant.name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">
                          {participant.name}
                        </p>
                        <p className="text-xs text-subtle-foreground">{participant.role}</p>
                      </div>
                      {participant.muted ? (
                        <MicOff className="size-4 text-subtle-foreground" aria-label="Muted" />
                      ) : (
                        <Mic className="size-4 text-muted-foreground" aria-label="Unmuted" />
                      )}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs leading-relaxed text-subtle-foreground">
                  Participants in this preview are illustrative — the real roster arrives with
                  the Meetings module.
                </p>
              </TabsContent>
              <TabsContent value="notes" className="mt-0 p-4">
                <Textarea
                  aria-label="Shared meeting notes"
                  placeholder="Type freely — notes are yours locally in this preview. Saving and collaboration arrive with the Meetings module."
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  className="min-h-48"
                />
                <p className="mt-2 text-xs text-subtle-foreground">
                  {notes.length} character{notes.length === 1 ? "" : "s"} — stored in this
                  browser session only.
                </p>
              </TabsContent>
              <TabsContent value="transcript" className="mt-0 p-4">
                <EmptyState
                  size="sm"
                  icon={Captions}
                  title="Live transcript arrives with the Meetings module"
                  description="Everything said on the record, searchable from Memory the moment the call ends."
                />
              </TabsContent>
            </div>
          </Tabs>
        </div>
      </div>

      <ConfirmDialog
        open={leaveOpen}
        onOpenChange={setLeaveOpen}
        title="Leave the preview meeting?"
        description="You'll return to the Meetings overview. Nothing is lost — the preview is illustrative."
        confirmLabel="Leave meeting"
        tone="danger"
        onConfirm={() => {
          setLeaveOpen(false);
          router.push(routes.app.meetings);
        }}
      />
    </div>
  );
}
