"use client";

/**
 * The persistent meeting workspace — the meeting's home before, during and
 * after the live call.
 *
 * Before: the Passport strip (purpose, previous occurrences of the series,
 * open commitments, unresolved questions) and the preparation surfaces.
 * During: a direct entry into the live room.
 * After: the structured Outcomes experience — end-of-meeting review
 * checklist, summary, follow-up recap drafted into the organizer's Inbox.
 *
 * The same workspace panels as the live room drive everything, so nothing
 * lives in two places.
 */

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  History,
  ListTodo,
  Mail,
  Send,
  Users,
  Video,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  MeetingWorkspaceProvider,
  useWorkspace,
} from "@/components/workspace/workspace-provider";
import {
  WorkspacePanels,
  WorkspaceChatPanel,
  type WorkspaceTabId,
} from "@/components/workspace/workspace-panels";
interface PassportData {
  meeting: {
    title: string;
    purpose: string;
    organizerName: string;
    scheduledStartUtc: string | null;
    seriesId: string | null;
    occurrenceIndex: number | null;
  };
  participants: { id: string; name: string; role: string; isGuest: boolean }[];
  previousOccurrences: {
    id: string;
    title: string;
    occurredAt: string;
    status: string;
    summary: string;
    decisions: { id: string; title: string; status: string }[];
    openActions: number;
  }[];
  openCommitments: {
    id: string;
    title: string;
    ownerName: string;
    dueAt: string | null;
    status: string;
    fromMeetingTitle: string;
  }[];
  unresolvedQuestions: { id: string; text: string }[];
  carriedParking: { id: string; text: string }[];
}

export function MeetingWorkspaceClient({
  meetingId,
  isLive,
  sideSlot,
}: {
  meetingId: string;
  isLive: boolean;
  sideSlot?: React.ReactNode;
}) {
  return (
    <MeetingWorkspaceProvider meetingId={meetingId} initial={null}>
      <WorkspaceBody meetingId={meetingId} isLive={isLive} sideSlot={sideSlot} />
    </MeetingWorkspaceProvider>
  );
}

function WorkspaceBody({
  meetingId,
  isLive,
  sideSlot,
}: {
  meetingId: string;
  isLive: boolean;
  sideSlot?: React.ReactNode;
}) {
  const { state, refresh } = useWorkspace();
  const [tab, setTab] = React.useState<WorkspaceTabId | "chat">("agenda");
  const [passport, setPassport] = React.useState<PassportData | null>(null);

  React.useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/meetings/${meetingId}/passport`, { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { ok: boolean; passport: PassportData };
        if (active && data.ok) setPassport(data.passport);
      } catch {
        // Passport is additive context — fail quiet.
      }
    })();
    return () => {
      active = false;
    };
  }, [meetingId]);

  const meetingOver = state.meeting.state === "ended";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      {/* ---------------- main column ---------------- */}
      <div className="min-w-0 space-y-4">
        {isLive ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3">
            <span className="flex items-center gap-2 text-sm font-semibold text-brand-800">
              <span className="relative flex size-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-500 opacity-60" />
                <span className="relative inline-flex size-2.5 rounded-full bg-brand-600" />
              </span>
              This meeting is live
            </span>
            <p className="flex-1 text-xs text-brand-700/80">Jump back in — the workspace stays in sync with the room.</p>
            <Link href={`/meetings/join/${meetingId}`} className={cn(buttonVariants({ variant: "primary", size: "sm" }), "gap-1.5")}>
              <Video className="size-4" aria-hidden="true" /> Join live room
            </Link>
          </div>
        ) : null}

        {/* the workspace panels (same components as the live room) */}
        <div className="flex h-[42rem] min-h-[32rem] flex-col overflow-hidden rounded-xl border bg-background shadow-xs">
          <WorkspacePanels activeTab={tab} onTabChange={setTab} chatSlot={<WorkspaceChatPanel meetingId={meetingId} />} />
        </div>

        {meetingOver ? <OutcomesSection onFollowUpDone={() => void refresh()} /> : null}
      </div>

      {/* ---------------- side column ---------------- */}
      <aside className="space-y-6">
        {passport ? <PassportSection passport={passport} /> : null}
        {sideSlot}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Passport strip — the persistent context of this meeting (and its series)
// ---------------------------------------------------------------------------

function PassportSection({ passport }: { passport: PassportData }) {
  const [open, setOpen] = React.useState(false);
  const series = passport.meeting.seriesId !== null;
  const hasContext =
    passport.previousOccurrences.length > 0 ||
    passport.openCommitments.length > 0 ||
    passport.unresolvedQuestions.length > 0 ||
    passport.carriedParking.length > 0;

  return (
    <section aria-labelledby="passport" className="space-y-3 rounded-xl border bg-background p-4 shadow-xs">
      <h2 id="passport" className="flex items-center gap-2 text-sm font-semibold">
        <BookOpenCheck className="size-4 text-brand-600" aria-hidden="true" />
        Meeting Passport
        {series && passport.meeting.occurrenceIndex ? (
          <Badge variant="brand">#{passport.meeting.occurrenceIndex} in series</Badge>
        ) : null}
      </h2>

      {passport.meeting.purpose ? (
        <p className="text-sm leading-relaxed text-muted-foreground">{passport.meeting.purpose}</p>
      ) : null}

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Users className="size-3.5" aria-hidden="true" />
        {passport.participants.length > 0
          ? passport.participants.map((participant) => participant.name).join(", ").slice(0, 120)
          : "No participants yet"}
      </div>

      {!hasContext ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          A clean slate — no previous context to carry into this meeting.
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className="flex w-full items-center justify-between rounded-lg bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-800 hover:bg-brand-100"
            aria-expanded={open}
          >
            <span className="flex items-center gap-1.5">
              <History className="size-3.5" aria-hidden="true" />
              {passport.previousOccurrences.length > 0
                ? `Last meeting + open commitments`
                : "Open commitments"}
            </span>
            <ArrowRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden="true" />
          </button>

          {open ? (
            <div className="space-y-3 text-xs">
              {passport.previousOccurrences.length > 0 ? (
                <div className="space-y-1.5">
                  {passport.previousOccurrences.slice(0, 2).map((occurrence) => (
                    <div key={occurrence.id} className="rounded-lg border p-2.5">
                      <p className="font-semibold">
                        {new Date(occurrence.occurredAt).toLocaleDateString([], { month: "short", day: "numeric" })} — {occurrence.title}
                      </p>
                      {occurrence.summary ? (
                        <p className="mt-1 line-clamp-3 leading-relaxed text-muted-foreground">{occurrence.summary}</p>
                      ) : (
                        <p className="mt-1 italic text-muted-foreground">No summary recorded.</p>
                      )}
                      {occurrence.decisions.length > 0 ? (
                        <p className="mt-1 text-muted-foreground">
                          Decisions: {occurrence.decisions.map((decision) => decision.title).join("; ")}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {passport.openCommitments.length > 0 ? (
                <div>
                  <p className="mb-1 font-semibold text-muted-foreground">Open commitments carried forward</p>
                  <ul className="space-y-1">
                    {passport.openCommitments.slice(0, 6).map((commitment) => {
                      const overdue =
                        commitment.dueAt !== null && new Date(commitment.dueAt).getTime() < Date.now();
                      return (
                        <li key={commitment.id} className="flex items-start gap-1.5">
                          <ListTodo className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className={overdue ? "font-medium text-rose-600" : ""}>
                            {commitment.title}
                            <span className="text-muted-foreground">
                              {" "}
                              · {commitment.ownerName || "unowned"}
                              {commitment.dueAt
                                ? ` · due ${new Date(commitment.dueAt).toLocaleDateString([], { month: "short", day: "numeric" })}`
                                : ""}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              {passport.unresolvedQuestions.length > 0 ? (
                <div>
                  <p className="mb-1 font-semibold text-muted-foreground">Unresolved from last time</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {passport.unresolvedQuestions.map((question) => (
                      <li key={question.id}>? {question.text}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {passport.carriedParking.length > 0 ? (
                <div>
                  <p className="mb-1 font-semibold text-muted-foreground">Still parked</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {passport.carriedParking.map((item) => (
                      <li key={item.id}>P {item.text}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Outcomes — the structured post-meeting experience
// ---------------------------------------------------------------------------

export function OutcomesSection({ onFollowUpDone }: { onFollowUpDone: () => void }) {
  const { state, mutate } = useWorkspace();
  const { permissions } = state;
  const [summary, setSummary] = React.useState(state.outcome?.summary ?? "");
  const [reviewed, setReviewed] = React.useState(Boolean(state.outcome?.reviewedAt));
  const [drafting, setDrafting] = React.useState(false);
  const [drafted, setDrafted] = React.useState(state.outcome?.followUpStatus === "drafted" || state.outcome?.followUpStatus === "sent");

  React.useEffect(() => {
    if (state.outcome?.summary && !summary) setSummary(state.outcome.summary);
  }, [state.outcome?.summary, summary]);

  // The end-of-meeting review checklist (host-facing, advisory, never blocking).
  const pendingApprovals = state.decisions.filter((decision) => decision.status === "pending-approval").length;
  const unownedActions = state.actions.filter((action) => !action.ownerName && action.status !== "completed").length;
  const undatedActions = state.actions.filter(
    (action) => action.dueAt === null && action.status !== "completed",
  ).length;
  const openAgenda = state.agenda.filter((item) => item.status === "planned" || item.status === "active").length;
  const parked = state.parking.filter((item) => item.status === "parked").length;
  const checklist = [
    { label: "Decisions awaiting approval", count: pendingApprovals, tone: "amber" as const },
    { label: "Actions without an owner", count: unownedActions, tone: "amber" as const },
    { label: "Actions without a due date", count: undatedActions, tone: "neutral" as const },
    { label: "Agenda items not completed", count: openAgenda, tone: "neutral" as const },
    { label: "Topics still in the parking lot", count: parked, tone: "neutral" as const },
  ].filter((entry) => entry.count > 0);

  async function completeReview() {
    const outcome = await mutate({
      type: "outcome.review",
      summary: summary.trim(),
      reviewJson: JSON.stringify({ checklist: checklist.map((entry) => entry.label) }),
    });
    if (outcome.ok) setReviewed(true);
  }

  async function draftFollowUp() {
    setDrafting(true);
    const outcome = await mutate({ type: "outcome.followUp", recipients: [] });
    setDrafting(false);
    if (outcome.ok) {
      setDrafted(true);
      onFollowUpDone();
    }
  }

  return (
    <section aria-labelledby="outcomes" className="space-y-4 rounded-xl border bg-background p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="outcomes" className="flex items-center gap-2 text-sm font-semibold">
          <ClipboardCheck className="size-4 text-brand-600" aria-hidden="true" />
          Meeting outcomes
        </h2>
        {reviewed ? (
          <Badge variant="success" className="gap-1">
            <CheckCircle2 className="size-3" aria-hidden="true" /> Review completed
          </Badge>
        ) : null}
      </div>

      {/* outcome summary strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Decisions", value: state.decisions.filter((d) => d.status === "approved").length, tone: "text-emerald-600" },
          { label: "Actions", value: state.actions.filter((a) => a.status !== "cancelled").length, tone: "text-brand-600" },
          { label: "Open questions", value: state.questions.filter((q) => q.status === "open").length, tone: "text-sky-600" },
          { label: "Parked topics", value: state.parking.filter((p) => p.status === "parked").length, tone: "text-amber-600" },
        ].map((entry) => (
          <div key={entry.label} className="rounded-lg bg-slate-50 px-3 py-2.5">
            <p className={cn("text-xl font-bold tabular-nums", entry.tone)}>{entry.value}</p>
            <p className="text-[11px] font-medium text-muted-foreground">{entry.label}</p>
          </div>
        ))}
      </div>

      {permissions.isHost ? (
        <>
          {/* review checklist */}
          {checklist.length > 0 ? (
            <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                Before you close out — review checklist
              </p>
              <ul className="space-y-0.5 text-xs text-amber-800/90">
                {checklist.map((entry) => (
                  <li key={entry.label} className="flex items-center gap-1.5">
                    <Clock className="size-3 shrink-0" aria-hidden="true" />
                    {entry.count}× {entry.label.toLowerCase()}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="space-y-2">
            <label htmlFor="outcome-summary" className="text-xs font-medium text-muted-foreground">
              Outcome summary — what happened, what it means
            </label>
            <textarea
              id="outcome-summary"
              rows={3}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder="Two or three honest sentences beat a wall of text…"
              className="w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
              maxLength={8000}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void completeReview()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-500"
              >
                <ClipboardCheck className="size-3.5" aria-hidden="true" />
                {reviewed ? "Update review" : "Complete review"}
              </button>
              <button
                type="button"
                onClick={() => void draftFollowUp()}
                disabled={drafting}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
              >
                <Mail className="size-3.5" aria-hidden="true" />
                {drafting ? "Drafting…" : drafted ? "Draft again in Inbox" : "Draft follow-up recap"}
              </button>
              {drafted ? (
                <Link href="/inbox" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                  Open the draft in Inbox <Send className="size-3" aria-hidden="true" />
                </Link>
              ) : null}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              The recap lands as a draft in your Inbox — nothing is ever sent externally without your approval.
            </p>
          </div>
        </>
      ) : null}
    </section>
  );
}
