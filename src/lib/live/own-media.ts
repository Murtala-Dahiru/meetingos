import { RoomEvent, Track, type Participant, type Room, type TrackPublication } from "livekit-client";

/**
 * Says what of one's own is on, as it changes, also when a host mutes. After a
 * connection is lost it can't be asked any more: the tracks are gone by then.
 */
export function followOwnMedia(room: Room, change: (own: { mic?: boolean; camera?: boolean }) => void): void {
  const tell = (publication: TrackPublication, person: Participant) => {
    if (person !== room.localParticipant) return;
    if (publication.source === Track.Source.Microphone) change({ mic: !publication.isMuted });
    if (publication.source === Track.Source.Camera) change({ camera: !publication.isMuted });
  };
  room.on(RoomEvent.LocalTrackPublished, tell);
  room.on(RoomEvent.TrackMuted, tell);
  room.on(RoomEvent.TrackUnmuted, tell);
}
