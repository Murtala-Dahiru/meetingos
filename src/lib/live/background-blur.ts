import * as React from "react";

/**
 * Blurring what is behind somebody, done by the camera's own system (such as
 * Windows Studio Effects or macOS). Browsers only offer it where it exists,
 * so it is only shown there: nothing here pretends to blur.
 */

type Blurry = { backgroundBlur?: boolean[] };

/** Whether it can be switched both ways. Some systems force it on for every app. */
export function canBlur(track: MediaStreamTrack | null | undefined): boolean {
  const offered = (track?.getCapabilities?.() as Blurry | undefined)?.backgroundBlur;
  return Array.isArray(offered) && offered.includes(true) && offered.includes(false);
}

/** Keeps the camera as the person wants it, also after it was switched off and on. Null leaves the system's own choice alone. */
export function useBackgroundBlur(track: MediaStreamTrack | null | undefined, wanted: boolean | null): { on: boolean } | null {
  const able = canBlur(track);
  const now = able ? (track!.getSettings() as { backgroundBlur?: boolean }).backgroundBlur === true : false;
  React.useEffect(() => {
    if (!able || wanted === null || !track || track.readyState !== "live") return;
    if ((track.getSettings() as { backgroundBlur?: boolean }).backgroundBlur === wanted) return;
    void track.applyConstraints({ ...track.getConstraints(), backgroundBlur: wanted } as MediaTrackConstraints).catch(() => undefined);
  }, [able, track, wanted]);
  return able ? { on: wanted ?? now } : null;
}
