"use client";

import * as React from "react";
import { browserTimeZone } from "@/lib/calendar/tz";
import type { Clock } from "@/components/calendar/format";

const never = () => () => undefined;
const usesHour12 = () => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true;

/** The guest's zone and clock. Null on the server, which can't know them. */
export function useGuestClock() {
  const detected = React.useSyncExternalStore(never, browserTimeZone, () => null);
  const hour12 = React.useSyncExternalStore(never, usesHour12, () => true);
  const [chosen, setZone] = React.useState<string | null>(null);
  const zone = chosen ?? detected;
  const clock = React.useMemo<Clock | null>(() => (zone ? { zone, hour12 } : null), [zone, hour12]);
  return { clock, setZone };
}
