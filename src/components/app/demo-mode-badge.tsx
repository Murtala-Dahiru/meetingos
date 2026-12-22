"use client";

/**
 * Demo Mode badge — shown in the topbar only while the session user is the
 * dedicated demo identity (demo@meetingos.dev). Keeps Demo Mode visible so
 * it can never be mistaken for a production session; it disappears entirely
 * when DEMO_MODE_ENABLED is off.
 */

import * as React from "react";
import { FlaskConical } from "lucide-react";

export function DemoModeBadge() {
  const [isDemo, setIsDemo] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    fetch("/api/auth/demo-session")
      .then((response) => response.json() as Promise<{ ok: boolean; demo?: boolean }>)
      .then((data) => {
        if (active) setIsDemo(Boolean(data.ok && data.demo));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  if (!isDemo) return null;

  return (
    <span
      className="hidden items-center gap-1.5 rounded-full border border-warning-200 bg-warning-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-warning-700 sm:inline-flex"
      title="You are exploring MeetingOS with isolated sample data."
    >
      <FlaskConical className="size-3" aria-hidden="true" />
      Demo Mode
    </span>
  );
}
