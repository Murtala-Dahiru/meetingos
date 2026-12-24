import type { ChosenDevices, DeviceKind, DeviceOffer } from "@/lib/live/devices";

/** What the buttons of a running conversation need to know and do. Calls and meetings both provide it. */
export interface LiveControls {
  phase: "connecting" | "connected" | "reconnecting" | "over";
  /** The own microphone as captured, also while it is muted. */
  microphone: MediaStreamTrack | null;
  toggle: (what: "mic" | "camera" | "screen") => Promise<void>;
  devices: ChosenDevices;
  pickDevice: (kind: DeviceKind, deviceId: string) => Promise<void>;
  problem: string | null;
  dismissProblem: () => void;
  offer: DeviceOffer | null;
  takeOffer: () => Promise<void>;
  dismissOffer: () => void;
  soundBlocked: boolean;
  startSound: () => Promise<void>;
  /** Others' cameras are not received, to save data. */
  saving: boolean;
  saveData: (on: boolean) => void;
}
