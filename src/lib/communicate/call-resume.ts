import { keepForReload, takeAfterReload } from "@/lib/live/reload-memory";

export type CallScreen = "full" | "window" | "pill";

export interface CallMemory {
  callId: string;
  /** Whose call it was: somebody else may sign in to the same tab. */
  me: string;
  mic: boolean;
  camera: boolean;
  screen: CallScreen;
  at: number;
}

const KEY = "meetingos.call.resume";

export const rememberCall = (memory: Omit<CallMemory, "at">, now = Date.now()): void => keepForReload(KEY, memory, now);
export const takeCall = (me: string, now = Date.now()): CallMemory | null => takeAfterReload<Omit<CallMemory, "at">>(KEY, me, now);
