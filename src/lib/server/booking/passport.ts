import { prisma } from "@/lib/server/db";
import { loadSubject, sharedMeetings, type Viewer } from "@/lib/server/people/access";
import { getContactCommitments } from "@/lib/server/people/commitments";
import { answersOf } from "./host";

/**
 * The booking behind a meeting, for its host's Passport. Facts come from the
 * booking and from meetings the host may read; suggestions are derived from
 * those facts by fixed rules and are marked as such. Guests never get this.
 */

export interface BookingPassport {
  bookingId: string;
  status: string;
  typeName: string;
  guest: { name: string; email: string; timeZone: string; contactId: string | null };
  answers: { label: string; answer: string }[];
  previous: { id: string; title: string; startUtc: string | null }[];
  owedByHost: { title: string; href: string | null; overdue: boolean }[];
  owedByGuest: { title: string; href: string | null; overdue: boolean }[];
  suggested: { agenda: string[]; checklist: string[]; questions: string[] };
}

const short = (text: string, length = 110) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1).trimEnd()}…` : line;
};

export async function getBookingPassport(host: Viewer, meetingId: string): Promise<BookingPassport | null> {
  const booking = await prisma.booking.findFirst({
    where: { organizerUserId: host.id, status: { not: "rescheduled" }, event: { meetingRecord: { id: meetingId, userId: host.id } } },
    orderBy: { createdAt: "desc" },
    include: { meetingType: { select: { name: true } }, event: { select: { startUtc: true, participants: { select: { emailAddress: true, contactId: true } } } } },
  });
  if (!booking) return null;
  const contactId = booking.event.participants.find((person) => person.emailAddress === booking.guestEmail)?.contactId ?? null;
  const subject = contactId ? await loadSubject(host.id, contactId) : null;
  const shared = await sharedMeetings(host, subject?.emails ?? [booking.guestEmail]);
  const commitments = subject ? await getContactCommitments(host, subject, shared) : null;
  const previous = shared
    .filter((meeting) => meeting.id !== meetingId && meeting.status !== "cancelled" && meeting.scheduledStartUtc && meeting.scheduledStartUtc < booking.event.startUtc && meeting.scheduledStartUtc < new Date())
    .sort((a, b) => b.scheduledStartUtc!.getTime() - a.scheduledStartUtc!.getTime())
    .slice(0, 5);
  const item = (entry: { title: string; href: string | null; overdue: boolean }) => ({ title: entry.title, href: entry.href, overdue: entry.overdue });
  const owedByHost = (commitments?.mine ?? []).slice(0, 5).map(item);
  const owedByGuest = [...(commitments?.theirs ?? []), ...(commitments?.waiting ?? [])].slice(0, 5).map(item);
  const answers = answersOf(booking);
  const first = booking.guestName.split(" ")[0]!;

  return {
    bookingId: booking.id,
    status: booking.status,
    typeName: booking.meetingType.name,
    guest: { name: booking.guestName, email: booking.guestEmail, timeZone: booking.guestTimeZone, contactId },
    answers,
    previous: previous.map((meeting) => ({ id: meeting.id, title: meeting.title, startUtc: meeting.scheduledStartUtc?.toISOString() ?? null })),
    owedByHost,
    owedByGuest,
    suggested: {
      agenda: [
        ...(previous.length ? [`Since “${short(previous[0]!.title, 60)}”`] : ["Introductions"]),
        ...answers.slice(0, 3).map((entry) => short(entry.answer)),
        ...(owedByHost.length + owedByGuest.length ? ["Open commitments"] : []),
        "Next steps and who takes them",
      ],
      checklist: [
        ...(answers.length ? [`Read what ${first} wrote when booking`] : []),
        ...(previous.length ? [`Look at “${short(previous[0]!.title, 60)}”`] : []),
        ...owedByHost.map((entry) => `Finish or update: ${short(entry.title, 80)}`),
      ],
      questions: [
        ...(answers.length ? [`What would make this a good use of ${first}'s time?`] : [`What does ${first} want to get out of this?`]),
        ...owedByGuest.slice(0, 2).map((entry) => `Where does “${short(entry.title, 60)}” stand?`),
      ],
    },
  };
}
