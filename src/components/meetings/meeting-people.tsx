"use client";

import * as React from "react";
import { VideoTile } from "@/components/meetings/video-tile";
import type { EngineParticipant } from "@/lib/meetings/use-meeting-engine";

/** The profile pictures of the people in the room, and the way to their profiles, by their place in the meeting. */

const PhotoContext = React.createContext<Record<string, string>>({});
const PeopleContext = React.createContext<Record<string, string>>({});
/** Whose profile opens from this place, if the viewer knows them. Guests get none. */
export const useMeetingPerson = (participantId: string): string | undefined => React.useContext(PeopleContext)[participantId];
export const useMeetingPhoto = (participantId: string | null | undefined): string | undefined => {
  const photos = React.useContext(PhotoContext);
  return participantId ? photos[participantId] : undefined;
};

export function MeetingPhotos({ meetingId, participants, enabled, children }: { meetingId: string; participants: EngineParticipant[]; enabled: boolean; children: React.ReactNode }) {
  const [photos, setPhotos] = React.useState<Record<string, string>>({});
  const [people, setPeople] = React.useState<Record<string, string>>({});
  const who = participants.map((person) => person.id).sort().join(",");
  React.useEffect(() => {
    if (!enabled || !who) return;
    let active = true;
    // A group arrives one by one; one question is enough for them.
    const timer = window.setTimeout(async () => {
      const response = await fetch(`/api/meetings/${meetingId}/photos`).catch(() => null);
      const data = (await response?.json().catch(() => null)) as { ok: boolean; photos: Record<string, string>; people?: Record<string, string> } | null;
      if (!active || !data?.ok) return;
      setPhotos(data.photos);
      setPeople(data.people ?? {});
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [enabled, meetingId, who]);
  return <PhotoContext.Provider value={photos}><PeopleContext.Provider value={people}>{children}</PeopleContext.Provider></PhotoContext.Provider>;
}

export function MeetingTile(props: Omit<React.ComponentProps<typeof VideoTile>, "photo">) {
  return <VideoTile {...props} photo={useMeetingPhoto(props.participant.id)} />;
}

/** What is worth showing small: a shared screen, else whoever speaks, else the first with a camera. */
export function mainPicture(participants: EngineParticipant[], speaker: string | null) {
  const others = participants.filter((person) => !person.isLocal);
  const speaking = others.find((person) => person.identity === speaker);
  return {
    self: participants.find((person) => person.isLocal),
    others,
    screen: others.find((person) => person.screenEnabled) ?? null,
    person: (speaking?.videoEnabled ? speaking : null) ?? others.find((person) => person.videoEnabled) ?? speaking ?? others[0] ?? null,
  };
}
