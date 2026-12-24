"use client";

import * as React from "react";
import { Volume2 } from "lucide-react";
import { useDevices } from "@/components/communicate/call-parts";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ChosenDevices, DeviceKind } from "@/lib/live/devices";

/** Choosing camera, microphone and speaker, before a meeting and during it. */

const KINDS = [
  { kind: "videoinput", label: "Camera", none: "No camera found" },
  { kind: "audioinput", label: "Microphone", none: "No microphone found" },
  { kind: "audiooutput", label: "Speaker", none: null },
] as const;

/** A short chord through the chosen speaker. Returns false where the browser can't choose one. */
async function playTestSound(speakerId: string | undefined): Promise<void> {
  const context = new AudioContext();
  const out = context.createMediaStreamDestination();
  const element = new Audio();
  element.srcObject = out.stream;
  if (speakerId && "setSinkId" in element) await element.setSinkId(speakerId).catch(() => undefined);
  for (const [index, frequency] of [523, 659, 784].entries()) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const at = context.currentTime + index * 0.16;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.18, at + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.7);
    oscillator.connect(gain).connect(out);
    oscillator.start(at);
    oscillator.stop(at + 0.75);
  }
  await element.play();
  await new Promise((resolve) => window.setTimeout(resolve, 1200));
  element.srcObject = null;
  await context.close();
}

export function DeviceSettings({ chosen, onPick, refreshKey = 0, blocked = [] }: { chosen: ChosenDevices; onPick: (kind: DeviceKind, deviceId: string) => void; /** Devices have names only after one was allowed. */ refreshKey?: React.Key; /** Not missing but forbidden, which the page says elsewhere. */ blocked?: DeviceKind[] }) {
  return <Pickers key={refreshKey} chosen={chosen} onPick={onPick} blocked={blocked} />;
}

function Pickers({ chosen, onPick, blocked }: { chosen: ChosenDevices; onPick: (kind: DeviceKind, deviceId: string) => void; blocked: DeviceKind[] }) {
  const devices = useDevices(true);
  const [playing, setPlaying] = React.useState(false);
  return (
    <div className="space-y-3">
      {KINDS.map(({ kind, label, none }) => {
        const options = devices.filter((device) => device.kind === kind);
        if (options.length === 0) return none && !blocked.includes(kind) ? <p key={kind} className="text-[13px] text-muted-foreground">{none}</p> : null;
        const value = options.some((device) => device.deviceId === chosen[kind]) ? chosen[kind]! : options[0]!.deviceId;
        return (
          <div key={kind} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-2">
            <label htmlFor={`device-${kind}`} className="text-[13px] text-muted-foreground">
              {label}
            </label>
            <Select value={value} onValueChange={(deviceId) => onPick(kind, deviceId)}>
              <SelectTrigger id={`device-${kind}`} className={kind === "audiooutput" ? undefined : "col-span-2"}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((device, index) => (
                  <SelectItem key={device.deviceId} value={device.deviceId}>
                    {device.label || `${label} ${index + 1}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {kind === "audiooutput" ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={playing}
                aria-label="Play a test sound"
                title="Play a test sound"
                onClick={() => {
                  setPlaying(true);
                  void playTestSound(value).catch(() => undefined).finally(() => setPlaying(false));
                }}
              >
                <Volume2 className={playing ? "animate-pulse text-brand-600" : undefined} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
