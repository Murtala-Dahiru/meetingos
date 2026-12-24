"use client";

import "./globals.css";
import { ErrorPage } from "@/components/shared/error-page";

/** When the frame around every page fails, this replaces all of it. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>This page couldn&apos;t load · MeetingOS</title>
        <ErrorPage {...props} />
      </body>
    </html>
  );
}
