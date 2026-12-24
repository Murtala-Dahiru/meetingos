import type { TimerState } from "./protocol";

/**
 * The shared timer. Only the server moves it; every browser counts from the
 * same start, so nobody's clock drifts. Time left may be negative: overtime.
 */

export interface TimerCommand {
  action: "start" | "pause" | "resume" | "stop" | "extend";
  kind: TimerState["kind"];
  durationMs?: number;
  agendaItemId: string | null;
}

const DEFAULT_MS = 5 * 60_000;

export function timeLeft(timer: TimerState, now: number): number | null {
  if (timer.durationMs === null) return null;
  if (!timer.running) return timer.remainingMs;
  return timer.durationMs - (now - (timer.startedAtMs ?? now));
}

export function nextTimer(current: TimerState | null, command: TimerCommand, now: number): TimerState | null {
  if (command.action === "start") {
    return {
      kind: command.kind,
      running: true,
      startedAtMs: now,
      durationMs: command.durationMs ?? DEFAULT_MS,
      remainingMs: null,
      agendaItemId: command.agendaItemId,
    };
  }
  if (command.action === "stop" || !current) return null;
  if (command.action === "extend") {
    const extra = command.durationMs ?? DEFAULT_MS;
    return {
      ...current,
      durationMs: (current.durationMs ?? 0) + extra,
      remainingMs: current.remainingMs === null ? null : current.remainingMs + extra,
    };
  }
  if (command.action === "pause") {
    return current.running ? { ...current, running: false, remainingMs: timeLeft(current, now) } : current;
  }
  if (current.running) return current;
  // Continue where it stopped: the time used so far lies before "now".
  const used = (current.durationMs ?? 0) - (current.remainingMs ?? 0);
  return { ...current, running: true, startedAtMs: now - used, remainingMs: null };
}
