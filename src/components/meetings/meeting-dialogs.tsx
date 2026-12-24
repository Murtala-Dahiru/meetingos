"use client";

import * as React from "react";
import { DeviceSettings } from "@/components/meetings/meeting-devices";
import type { RoomDialog } from "@/components/meetings/live-room";
import type { MeetingStart } from "@/components/meetings/meeting-layer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { copyWhenReady, type LinkAnswer, meetingLink, ownLink } from "@/lib/meetings/share";
import type { HostActionFn } from "@/lib/meetings/use-host-controls";
import type { MeetingEngine } from "@/lib/meetings/use-meeting-engine";
import { canTranscribe } from "@/lib/meetings/use-speech-to-text";

const KEYS: [string, string][] = [
  ["M", "Microphone on or off"],
  ["Space", "Hold to talk while muted"],
  ["V", "Camera on or off"],
  ["S", "Share your screen, or stop"],
  ["H", "Raise or lower your hand"],
  ["C", "Chat"],
  ["P", "People"],
  ["G", "Gallery or speaker view"],
  ["W", "Keep working, meeting in a small window"],
  ["Ctrl Shift D", "Microphone, anywhere in MeetingOS"],
  ["Ctrl Shift E", "Camera, anywhere in MeetingOS"],
];

/** The link to give to others. Guests see the one they came by. */
function ShareLink({ start }: { start: MeetingStart }) {
  const [answer, setAnswer] = React.useState<LinkAnswer | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const { meetingId, isGuest, link, title } = start;
  React.useEffect(() => {
    let active = true;
    void (isGuest && link ? Promise.resolve<LinkAnswer>({ ok: true, url: ownLink(link) }) : meetingLink(meetingId)).then((next) => active && setAnswer(next));
    return () => {
      active = false;
    };
  }, [isGuest, link, meetingId]);
  if (!answer) return <p role="status" className="text-sm text-muted-foreground">Loading the link…</p>;
  if (!answer.ok) return <p role="status" className="text-sm text-muted-foreground">{answer.message}</p>;
  const copy = (label: string, wording?: (url: string) => string) => (
    <Button
      type="button"
      variant="outline"
      onClick={() => void copyWhenReady(Promise.resolve(answer), wording).then((refusal) => {
        setProblem(refusal);
        setCopied(refusal ? null : label);
        window.setTimeout(() => setCopied(null), 2500);
      })}
    >
      {copied === label ? "Copied" : label}
    </Button>
  );
  return (
    <>
      <p className="break-all rounded-lg bg-surface px-3 py-2.5 text-[13px]">{answer.url}</p>
      {isGuest ? null : (
        <div className="flex flex-wrap gap-2">
          {copy("Copy the link")}
          {copy("Copy the invitation", (url) => `Join “${title}” on MeetingOS, in your browser and without an account:\n${url}`)}
        </div>
      )}
      {problem ? <p role="alert" className="text-xs text-danger-700">{problem} Select the link above instead.</p> : null}
      <p className="text-xs text-muted-foreground">{isGuest ? "You are here as a guest. If you lose the connection, open this link again." : "It opens in any browser. No account or app is needed."}</p>
    </>
  );
}

/** What the room asks and explains. */
export function MeetingDialogs({ start, engine, onAction, dialog, onClose, onTranscribe }: {
  start: MeetingStart;
  engine: MeetingEngine;
  onAction: HostActionFn;
  dialog: RoomDialog | null;
  onClose: () => void;
  /** The host started a transcript: their own words are part of it. */
  onTranscribe: () => void;
}) {
  const [endError, setEndError] = React.useState<string | null>(null);
  const [ending, setEnding] = React.useState(false);
  const change = (open: boolean) => {
    if (open) return;
    setEndError(null);
    onClose();
  };
  const running = engine.transcribedBy !== null;
  const buttons = (children: React.ReactNode) => (
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="outline" onClick={() => change(false)}>Cancel</Button>
      {children}
    </div>
  );
  return (
    <Dialog open={dialog !== null} onOpenChange={change}>
      <DialogContent>
        {dialog === "devices" ? (
          <>
            <DialogHeader>
              <DialogTitle>Camera and sound</DialogTitle>
              <DialogDescription>A change applies at once and is remembered on this device.</DialogDescription>
            </DialogHeader>
            <DeviceSettings chosen={engine.controls.devices} onPick={(kind, deviceId) => void engine.switchDevice(kind, deviceId)} />
            <p className="text-[13px] text-muted-foreground">Your browser removes echo and steady background noise from your microphone. How well depends on the browser and the device.</p>
          </>
        ) : null}

        {dialog === "details" ? (
          <>
            <DialogHeader>
              <DialogTitle>{start.title}</DialogTitle>
              <DialogDescription>Hosted by {start.hostName}</DialogDescription>
            </DialogHeader>
            <ShareLink start={start} />
          </>
        ) : null}

        {dialog === "record" ? (
          <>
            <DialogHeader>
              <DialogTitle>Record this meeting?</DialogTitle>
              <DialogDescription>Everyone is told and sees “Recording” while it runs. Make sure they agree first.</DialogDescription>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Your browser makes the recording, so keep MeetingOS open. You can go to other pages meanwhile. It stops by itself after about 40 minutes and is saved in the meeting&apos;s workspace.
            </p>
            {buttons(<Button onClick={() => { change(false); void engine.startRecording(); }}>Start recording</Button>)}
          </>
        ) : null}

        {dialog === "transcript" ? (
          <>
            <DialogHeader>
              <DialogTitle>{running ? "Stop the transcript?" : "Start a transcript?"}</DialogTitle>
              <DialogDescription>
                {running ? "What was said so far stays in the meeting's workspace." : "Everyone is told, and each person decides whether their own words are written down."}
              </DialogDescription>
            </DialogHeader>
            {running ? null : (
              <p className="text-sm text-muted-foreground">
                {canTranscribe()
                  ? "Each person's browser turns their own speech into text and may use its maker's speech service for it. By starting, you agree to that for your words. Captions appear during the meeting, and the text is saved with it."
                  : "This browser can't turn speech into text, so your own words won't be part of it. People using Chrome, Edge or Safari can add theirs."}
              </p>
            )}
            {buttons(
              <Button
                onClick={() => {
                  change(false);
                  if (!running) onTranscribe();
                  onAction(running ? "transcript-stop" : "transcript-start");
                }}
              >
                {running ? "Stop the transcript" : "Start the transcript"}
              </Button>,
            )}
          </>
        ) : null}

        {dialog === "end" ? (
          <>
            <DialogHeader>
              <DialogTitle>End the meeting for everyone?</DialogTitle>
              <DialogDescription>
                {engine.participants.length > 1 ? "Everyone is disconnected." : "Nobody can join any more."} Notes, decisions and the chat stay in the workspace.
              </DialogDescription>
            </DialogHeader>
            {endError ? <p role="alert" className="text-sm text-danger-700">{endError}</p> : null}
            {buttons(
              <Button
                variant="destructive"
                disabled={ending}
                onClick={() => {
                  setEnding(true);
                  void engine.endForEveryone().then((problem) => {
                    setEnding(false);
                    setEndError(problem);
                    if (!problem) change(false);
                  });
                }}
              >
                {ending ? "Ending…" : "End meeting"}
              </Button>,
            )}
          </>
        ) : null}

        {dialog === "keys" ? (
          <>
            <DialogHeader>
              <DialogTitle>Keyboard shortcuts</DialogTitle>
              <DialogDescription>They work while you aren&apos;t typing.</DialogDescription>
            </DialogHeader>
            <dl className="grid gap-1.5">
              {KEYS.map(([key, text]) => (
                <div key={key} className="flex items-center justify-between gap-4 text-sm">
                  <dt>{text}</dt>
                  <dd className="flex gap-1">{key.split(" ").map((part) => <Kbd key={part}>{part}</Kbd>)}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
