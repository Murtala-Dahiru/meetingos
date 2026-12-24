import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { redirect } from "next/navigation";
import { JoinProblem } from "@/components/meetings/join-frame";
import { MeetingRoomClient } from "@/components/meetings/meeting-room-client";
import { photosOf } from "@/lib/server/communicate/photos";
import { belongsTo, isInvited, loadMeetingContext, readGuestIdentity } from "@/lib/server/meetings/authorization";
import { linkExpired } from "@/lib/server/meetings/guest-access";
import { currentOccurrenceId, reconcileRooms } from "@/lib/server/meetings/lifecycle";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { meetingAuthority } from "@/lib/server/tenant";

/** The same words for a link that was reset, mistyped or never existed: which of them it is concerns nobody. */
export function LinkGone({ signInTo }: { signInTo?: string }) {
  return (
    <JoinProblem title="This link doesn't lead to a meeting" signInTo={signInTo}>
      It may have been replaced, or copied only in part. Ask the person who invited you for the current link.
      {signInTo ? " If you have an account that was invited, sign in to join." : ""}
    </JoinProblem>
  );
}

/**
 * Everything before the room. Shows only what this visitor may know: a
 * meeting with a passcode doesn't even say its name before it was entered.
 * Whether they get in is decided by /api/meetings/join.
 */
export async function JoinScreen({ meetingId, link }: { meetingId: string; link: { token: string; email: string | null } | null }) {
  const [found, user] = await Promise.all([loadMeetingContext(meetingId), getSessionUser()]);
  if (!found) return <LinkGone />;

  // The link of a repeating meeting keeps working: it leads to the next one.
  const today = await currentOccurrenceId(found);
  if (today !== found.id && !link) redirect(`/meetings/join/${today}`);
  await reconcileRooms({ id: today }).catch(() => undefined);
  const [record, authority, invited] = await Promise.all([loadMeetingContext(today), meetingAuthority(user?.id, found), isInvited(today, user?.email)]);
  if (!record || (!link && !authority && user && !(await belongsTo(record, user)))) return <LinkGone />;

  const here = link ? `/meet/${link.token}` : `/meetings/join/${record.id}`;
  if (record.status === "cancelled") return <JoinProblem title="This meeting was cancelled">Nothing is wrong with your link. Ask the host if there is a new time.</JoinProblem>;
  const rules = await getOrgPolicy(record.organizationId);
  if (!authority) {
    if (!user && link && record.status === "scheduled" && (await linkExpired(record))) {
      return <JoinProblem title="This link has expired">The meeting it was for is over. Ask the host for a new link.</JoinProblem>;
    }
    if (!user && (record.accessPolicy?.guestsAllowed === false || !rules.guestsInMeetings)) {
      return <JoinProblem title="You need an account for this meeting" signInTo={here}>{rules.guestsInMeetings ? "The host" : "The organization"} allows only people who are signed in to MeetingOS.</JoinProblem>;
    }
    if (record.guestAccess?.invitedOnly && !invited && !link?.email) {
      return (
        <JoinProblem title="Only invited people can join" signInTo={user ? undefined : here}>
          {user ? `Your account ${user.email} isn't on the invitation. Use the link from your invitation, or ask the host to invite you.` : "Use the personal link from your invitation, or sign in with the address that was invited."}
        </JoinProblem>
      );
    }
  }

  const requiresPasscode = authority === null && !invited && Boolean(record.accessPolicy?.passcodeHash);
  const [host, photos, guest] = await Promise.all([
    prisma.user.findUnique({ where: { id: record.userId }, select: { name: true } }),
    user ? photosOf([user.id]) : null,
    user ? null : readGuestIdentity(),
  ]);
  return (
    <MeetingRoomClient
      meetingId={record.id}
      link={link?.token}
      meetingTitle={requiresPasscode ? null : record.title}
      hostName={requiresPasscode ? null : (host?.name ?? "")}
      scheduledStartUtc={requiresPasscode || record.origin === "personal" ? null : (record.scheduledStartUtc?.toISOString() ?? null)}
      live={record.room?.status === "active"}
      isGuest={!user}
      initialDisplayName={user?.name ?? (guest && guest.name !== "Guest" ? guest.name : "")}
      photo={user ? (photos?.get(user.id) ?? null) : null}
      ended={record.status === "completed"}
      isHost={authority !== null}
      requiresPasscode={requiresPasscode}
      waitingRoomEnabled={authority === null && !invited && ((record.accessPolicy?.waitingRoomEnabled ?? true) || rules.requireWaitingRoom || (record.guestAccess?.invitedOnly ?? false))}
    />
  );
}
