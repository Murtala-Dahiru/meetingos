/**
 * LiveKit room truth — lists rooms + participants straight from the SFU.
 * Usage: node scripts/lk-truth.mjs [roomName]
 */
import { readFileSync } from "node:fs";
import { RoomServiceClient } from "livekit-server-sdk";

const env = Object.fromEntries(
  readFileSync("/home/z/my-project/.env", "utf8")
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).split(" #")[0].trim()]),
);

const client = new RoomServiceClient(env.LIVEKIT_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
const rooms = await client.listRooms([]);
if (rooms.length === 0) {
  console.log("no active rooms");
}
for (const room of rooms) {
  const participants = await client.listParticipants(room.name);
  console.log(`ROOM ${room.name} | server participants: ${room.numParticipants}`);
  for (const p of participants) {
    const tracks = p.tracks.map((t) => `${t.source}:${t.muted ? "muted" : "live"}`).join(" ");
    console.log(`  ${p.identity} | name=${p.name} | state=${p.state} | ${tracks}`);
  }
}
