import { awayFromCall, callHistory, declineCall, endCall, joinCall, leaveCall, mutePerson, removePerson, ringPerson, startCall } from "@/lib/server/communicate/calls";
import { route } from "@/lib/server/communicate/http";
import { callSchema } from "@/lib/server/communicate/schemas";

export const maxDuration = 30;

export const GET = route({ bucket: "list", limit: 120 }, ({ ctx, query }) => {
  const before = new Date(query.get("before") ?? NaN);
  return callHistory(ctx.user, Number.isNaN(before.getTime()) ? undefined : before);
});
export const POST = route({ bucket: "call", limit: 30, body: callSchema }, ({ ctx, body }) => {
  switch (body.do) {
    case "start": return startCall(ctx.user, body.conversationId, body.media);
    case "join": return joinCall(ctx.user, body.callId);
    case "decline": return declineCall(ctx.user, body.callId);
    case "leave": return leaveCall(ctx.user, body.callId);
    case "end": return endCall(ctx.user, body.callId);
    case "away": return awayFromCall(ctx.user, body.callId);
    case "mute": return mutePerson(ctx.user, body.callId, body.userId);
    case "remove": return removePerson(ctx.user, body.callId, body.userId);
    case "ring": return ringPerson(ctx.user, body.callId, body.userId);
  }
});
