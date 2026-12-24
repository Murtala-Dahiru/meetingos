import type { Room } from "livekit-client";

/** Cameras, microphones and speakers: what was chosen last time, and what is plugged in or pulled out meanwhile. */

export type DeviceKind = "audioinput" | "audiooutput" | "videoinput";
export type ChosenDevices = Partial<Record<DeviceKind, string>>;

/** Something was plugged in while talking. */
export interface DeviceOffer {
  label: string;
  devices: ChosenDevices;
}

const KEY = "meetingos.call.devices";

/** Stand-ins the browser lists beside the real devices. */
const isReal = (device: MediaDeviceInfo) => device.deviceId !== "" && device.deviceId !== "default" && device.deviceId !== "communications";

/** The devices chosen last time, on this computer. Calls and meetings share them. */
export function chosenDevices(): ChosenDevices {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as ChosenDevices;
  } catch {
    return {};
  }
}

export function rememberDevice(kind: DeviceKind, deviceId: string): ChosenDevices {
  const next = { ...chosenDevices(), [kind]: deviceId };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Only for this time, then.
  }
  return next;
}

export const listDevices = async (): Promise<MediaDeviceInfo[]> => (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];

/** What changed between two looks at the devices. */
export function compareDevices(before: MediaDeviceInfo[], now: MediaDeviceInfo[]): { removed: MediaDeviceInfo[]; offer: DeviceOffer | null } {
  const has = (list: MediaDeviceInfo[], device: MediaDeviceInfo) => list.some((other) => other.deviceId === device.deviceId && other.kind === device.kind);
  const added = now.filter((device) => !has(before, device));
  const input = added.find((device) => device.kind === "audioinput");
  const output = added.find((device) => device.kind === "audiooutput");
  const main = input ?? output;
  return {
    removed: before.filter((device) => !has(now, device)),
    offer: main?.label
      ? {
          // Windows adds the USB number, which says nothing to a person.
          label: main.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, ""),
          devices: { ...(input ? { audioinput: input.deviceId } : {}), ...(output ? { audiooutput: output.deviceId } : {}) },
        }
      : null,
  };
}

/** Watches the devices of a running conversation. Whatever was pulled out is replaced by the computer's default. */
export function watchDevices(room: () => Room | null, on: { lost: (label: string) => void; offer: (offer: DeviceOffer | null) => void }): () => void {
  let known: MediaDeviceInfo[] | null = null;
  let stopped = false;
  const look = async () => {
    const before = known;
    const now = (await listDevices()).filter(isReal);
    if (stopped) return;
    known = now;
    if (!before || !before.some((device) => device.label)) return;
    const { removed, offer } = compareDevices(before, now);
    if (removed.some((device) => device.deviceId === room()?.getActiveDevice(device.kind as DeviceKind))) {
      for (const kind of new Set(removed.map((device) => device.kind as DeviceKind))) if (now.some((device) => device.kind === kind)) await room()?.switchActiveDevice(kind, "default").catch(() => undefined);
      if (!stopped) on.lost(removed[0]!.label || "A device");
    }
    on.offer(offer);
  };
  // The first look comes after the permission question, when devices have names.
  const first = window.setTimeout(() => void look(), 4_000);
  const changed = () => void look();
  navigator.mediaDevices?.addEventListener?.("devicechange", changed);
  return () => {
    stopped = true;
    window.clearTimeout(first);
    navigator.mediaDevices?.removeEventListener?.("devicechange", changed);
  };
}
