"use client";

import * as React from "react";
import { showTime } from "@/lib/display-clock";

/**
 * Renders an ISO timestamp in the viewer's locale and time zone (see lib/display-clock) without a
 * hydration mismatch: the server (and first client paint) render a stable
 * placeholder, and the localized text appears after mount.
 */
export function LocalTime({
  iso,
  options,
  placeholder = "",
  className,
}: {
  iso: string;
  options: Intl.DateTimeFormatOptions;
  placeholder?: string;
  className?: string;
}) {
  const [text, setText] = React.useState<string | null>(null);
  const key = JSON.stringify(options);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- locale formatting must run in the browser (SSR-safe)
    setText(showTime(iso, JSON.parse(key) as Intl.DateTimeFormatOptions));
  }, [iso, key]);
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {text ?? placeholder}
    </time>
  );
}
