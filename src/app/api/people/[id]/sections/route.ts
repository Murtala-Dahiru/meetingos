import { NextResponse } from "next/server";
import { loadPerson } from "@/lib/server/people/person";
import { getContactCommitments } from "@/lib/server/people/commitments";
import { refuse, signedIn } from "@/lib/server/people/http";
import { listNoteVersions } from "@/lib/server/people/notes";
import { getBrief, getContactConversations, getContactMeetings, getContinuity, getSharedContext, previewThread } from "@/lib/server/people/profile";

/** One section of a profile, read when it is opened: ?section=meetings */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, denied } = await signedIn("people-sections", 180);
  if (denied) return denied;
  const subject = await loadPerson(user, decodeURIComponent((await params).id));
  if (!subject) return refuse(404, "Contact not found.", "not-found");
  const query = new URL(request.url).searchParams;
  const page = Number.parseInt(query.get("page") ?? "1", 10) || 1;
  const read = async () => {
    switch (query.get("section")) {
      case "continuity":
        return getContinuity(user, subject);
      case "meetings":
        return getContactMeetings(user, subject.emails, Math.min(Math.max(page, 1) * 30, 300));
      case "conversations":
        return getContactConversations(user.id, subject.emails, { q: query.get("q"), page });
      case "thread":
        return previewThread(user.id, subject.emails, query.get("thread") ?? "");
      case "commitments":
        return getContactCommitments(user, subject);
      case "context":
        return getSharedContext(user, subject.emails);
      case "prepare":
        return getBrief(user, subject);
      case "note-versions":
        return listNoteVersions(user.id, subject.contact.id, query.get("note") ?? "");
      default:
        return null;
    }
  };
  const data = await read();
  return data === null ? refuse(404, "Not found.", "not-found") : NextResponse.json({ ok: true, data });
}
