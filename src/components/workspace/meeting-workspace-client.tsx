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

import { copyText } from "@/lib/copy";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  ListTodo,
  Mail,
  Pencil,
  Send,
  Video,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { useRunningMeeting } from "@/lib/meetings/running";
import { cn } from "@/lib/utils";
import {
  MeetingWorkspaceProvider,
  WorkspaceGate,
  useWorkspace,
} from "@/components/workspace/workspace-provider";
import {
  WorkspacePanels,
  WorkspaceChatPanel,
  type WorkspaceTabId,
} from "@/components/workspace/workspace-panels";
import { useNow } from "@/components/workspace/panel-primitives";
import { showTime } from "@/lib/display-clock";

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

const LINKABLE: readonly WorkspaceTabId[] = ["agenda", "notes", "documents", "decisions", "actions", "polls", "questions", "parking"];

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
    <MeetingWorkspaceProvider meetingId={meetingId}>
      <WorkspaceGate>
        <WorkspaceBody meetingId={meetingId} isLive={isLive} sideSlot={sideSlot} />
      </WorkspaceGate>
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
  const inside = useRunningMeeting()?.meetingId === meetingId;
  const { state } = useWorkspace();
  // Links from Home, People and Intelligence open the panel they are about.
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = React.useState<WorkspaceTabId>(LINKABLE.find((id) => id === asked) ?? "agenda");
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
    <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_380px]">
      {/* ---------------- work surface ---------------- */}
      <div className="flex min-w-0 flex-col lg:border-r">
        {!isLive && state.meeting.state === "live" && !inside ? (
          <div className="flex flex-wrap items-center gap-3 border-b bg-live-50 px-4 py-2.5 sm:px-6 lg:px-8">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-live-700">
              <span className="size-2 animate-live-pulse rounded-full bg-live-600" aria-hidden="true" />
              Live now
            </span>
            <p className="flex-1 text-caption text-muted-foreground">The meeting has started.</p>
            <Link href={`/meetings/join/${meetingId}`} className={cn(buttonVariants({ variant: "live", size: "sm" }))}>
              <Video aria-hidden="true" /> Join
            </Link>
          </div>
        ) : null}

        {meetingOver ? (
          <div className="border-b px-4 py-7 sm:px-6 lg:px-10">
            <OutcomesSection />
          </div>
        ) : null}

        {/* the workspace panels (same components as the live room) */}
        <div className="flex h-[min(46rem,calc(100svh-13rem))] min-h-[30rem] flex-col">
          <WorkspacePanels layout="rail" activeTab={tab} onTabChange={setTab} chatSlot={<WorkspaceChatPanel meetingId={meetingId} visible={tab === "chat"} />} />
        </div>

      </div>

      {/* ---------------- Passport column ---------------- */}
      <aside aria-label="Meeting Passport" className="min-w-0 border-t bg-surface/40 lg:border-t-0">
        {passport ? <PassportSection passport={passport} /> : null}
        {sideSlot}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Passport — the persistent context of this meeting (and its series)
// ---------------------------------------------------------------------------

function PassportSection({ passport }: { passport: PassportData }) {
  const now = useNow();
  const series = passport.meeting.seriesId !== null;
  const hasContext =
    passport.previousOccurrences.length > 0 ||
    passport.openCommitments.length > 0 ||
    passport.unresolvedQuestions.length > 0 ||
    passport.carriedParking.length > 0;

  return (
    <section aria-labelledby="passport" className="px-5 py-4">
      <h2 id="passport" className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
        <BookOpenCheck className="size-3.5 text-brand-600" aria-hidden="true" />
        Passport
        {series && passport.meeting.occurrenceIndex ? (
          <span className="ml-auto text-caption font-normal text-muted-foreground">
            Meeting {passport.meeting.occurrenceIndex} in this series
          </span>
        ) : null}
      </h2>

      <dl className="mt-3 space-y-4 text-[13px]">
        {!hasContext ? (
          <div>
            <dt className="eyebrow">Carried forward</dt>
            <dd className="mt-1 leading-5 text-muted-foreground">
              Nothing yet. Decisions, open commitments and unresolved questions from this meeting will be
              carried into the next one in its series.
            </dd>
          </div>
        ) : null}

        {passport.previousOccurrences.length > 0 ? (
          <div>
            <dt className="eyebrow">Last time</dt>
            <dd className="mt-1.5 space-y-3">
              {passport.previousOccurrences.slice(0, 2).map((occurrence) => (
                <div key={occurrence.id} className="border-l-2 border-border-strong pl-3">
                  <p className="font-medium text-foreground">
                    {occurrence.title}
                    <span className="font-normal text-muted-foreground">
                      {" · "}
                      {showTime(occurrence.occurredAt, { month: "short", day: "numeric" })}
                    </span>
                  </p>
                  {occurrence.summary ? (
                    <p className="mt-1 line-clamp-4 leading-5 text-muted-foreground">{occurrence.summary}</p>
                  ) : (
                    <p className="mt-1 text-muted-foreground">No summary recorded.</p>
                  )}
                  {occurrence.decisions.length > 0 ? (
                    <ul className="mt-1.5 space-y-0.5">
                      {occurrence.decisions.map((decision) => (
                        <li key={decision.title} className="flex gap-1.5 text-foreground">
                          <span className="text-success-700" aria-hidden="true">✓</span>
                          <span className="sr-only">Decision: </span>
                          {decision.title}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
            </dd>
          </div>
        ) : null}

        {passport.openCommitments.length > 0 ? (
          <div>
            <dt className="eyebrow">Open commitments</dt>
            <dd className="mt-1.5">
              <ul className="space-y-1.5">
                {passport.openCommitments.slice(0, 6).map((commitment) => {
                  const overdue = commitment.dueAt !== null && new Date(commitment.dueAt).getTime() < now;
                  return (
                    <li key={commitment.id} className="flex items-start gap-2">
                      <ListTodo className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="text-foreground">{commitment.title}</span>
                        <span className={cn("block text-caption", overdue ? "text-danger-700" : "text-muted-foreground")}>
                          {commitment.ownerName || "Unassigned"}
                          {commitment.dueAt
                            ? ` · ${overdue ? "overdue since" : "due"} ${showTime(commitment.dueAt, { month: "short", day: "numeric" })}`
                            : ""}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </dd>
          </div>
        ) : null}

        {passport.unresolvedQuestions.length > 0 ? (
          <div>
            <dt className="eyebrow">Unresolved last time</dt>
            <dd className="mt-1.5">
              <ul className="list-disc space-y-1 pl-4 text-foreground marker:text-subtle-foreground">
                {passport.unresolvedQuestions.map((question) => (
                  <li key={question.id}>{question.text}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}

        {passport.carriedParking.length > 0 ? (
          <div>
            <dt className="eyebrow">Still parked</dt>
            <dd className="mt-1.5">
              <ul className="list-disc space-y-1 pl-4 text-foreground marker:text-subtle-foreground">
                {passport.carriedParking.map((item) => (
                  <li key={item.id}>{item.text}</li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Outcomes — the structured post-meeting experience
// ---------------------------------------------------------------------------

export function OutcomesSection() {
  const { state, mutate } = useWorkspace();
  const { permissions } = state;
  const { outcome } = state;
  /** What is typed but not saved; until then the saved summary shows. */
  const [draft, setDraft] = React.useState<string | null>(null);
  const summary = draft ?? outcome?.summary ?? "";
  const reviewed = Boolean(outcome?.reviewedAt);
  const drafted = outcome?.followUpStatus === "drafted" || outcome?.followUpStatus === "sent";
  const now = useNow();
  const [editing, setEditing] = React.useState(!outcome?.summary);
  const [drafting, setDrafting] = React.useState(false);
  /** Without a connected mailbox the recap is shown here to copy. */
  const [recap, setRecap] = React.useState<{ subject: string; text: string } | null>(null);
  const [copied, setCopied] = React.useState(false);

  // The end-of-meeting review checklist (host-facing, advisory, never blocking).
  const pendingApprovals = state.decisions.filter((decision) => decision.status === "pending-approval").length;
  const unownedActions = state.actions.filter((action) => !action.ownerName && action.status !== "completed").length;
  const undatedActions = state.actions.filter(
    (action) => action.dueAt === null && action.status !== "completed",
  ).length;
  const openAgenda = state.agenda.filter((item) => item.status === "planned" || item.status === "active").length;
  const parked = state.parking.filter((item) => item.status === "parked").length;
  const checklist = [
    { label: "Decisions awaiting approval", count: pendingApprovals },
    { label: "Actions without an owner", count: unownedActions },
    { label: "Actions without a due date", count: undatedActions },
    { label: "Agenda items not completed", count: openAgenda },
    { label: "Topics still in the parking lot", count: parked },
  ].filter((entry) => entry.count > 0);

  async function completeReview() {
    const saved = await mutate({
      type: "outcome.review",
      summary: summary.trim(),
      reviewJson: JSON.stringify({ checklist: checklist.map((entry) => entry.label) }),
    });
    if (saved.ok) {
      setDraft(null);
      if (summary.trim() && !drafting) setEditing(false);
    }
  }

  async function draftFollowUp() {
    setDrafting(true);
    // The recap quotes the summary, so what is typed is saved first.
    if (draft !== null) await completeReview();
    const made = await mutate({ type: "outcome.followUp", recipients: [] });
    setDrafting(false);
    if (made.ok) setRecap(made.result.drafted ? null : (made.result as { subject: string; text: string }));
  }

  const decisions = state.decisions.filter((decision) => decision.status === "approved");
  const actions = state.actions.filter((action) => action.status !== "cancelled");
  const openActions = actions.filter((action) => action.status !== "completed").length;

  return (
    <section aria-labelledby="outcomes" className="max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="outcomes" className="text-[19px] font-semibold tracking-[-0.016em] text-foreground">
          What came out of it
        </h2>
        <span className="flex items-center gap-2">
          {reviewed ? (
            <Badge variant="success" className="gap-1">
              <CheckCircle2 className="size-3" aria-hidden="true" /> Reviewed
            </Badge>
          ) : null}
          {permissions.isHost && !editing ? (
            <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" /> Edit and share
            </Button>
          ) : null}
        </span>
      </div>

      {summary && !editing ? <p className="mt-3 max-w-[68ch] whitespace-pre-wrap text-[17px] leading-7 text-foreground">{summary}</p> : null}
      {!summary && !permissions.isHost ? <p className="mt-3 text-body text-muted-foreground">The host hasn&apos;t written a summary yet.</p> : null}

      <div className="mt-6 grid gap-x-12 gap-y-8 xl:grid-cols-2">
        <div>
          <h3 className="border-b pb-2 text-[13px] font-semibold text-foreground">
            Decisions <span className="ml-1 font-normal tabular-nums text-muted-foreground">{decisions.length}</span>
          </h3>
          {decisions.length > 0 ? (
            <ul className="divide-y">
              {decisions.map((decision) => (
                <li key={decision.id} className="flex gap-3 py-3">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-600" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-body font-medium text-foreground">{decision.title}</p>
                    {decision.rationale ? <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{decision.rationale}</p> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-3 text-body text-muted-foreground">No decisions were approved.</p>
          )}
        </div>
        <div>
          <h3 className="border-b pb-2 text-[13px] font-semibold text-foreground">
            Actions{" "}
            <span className="ml-1 font-normal tabular-nums text-muted-foreground">{actions.length > 0 ? `${openActions} of ${actions.length} open` : 0}</span>
          </h3>
          {actions.length > 0 ? (
            <ul className="divide-y">
              {actions.map((action) => {
                const done = action.status === "completed";
                const late = !done && action.dueAt !== null && new Date(action.dueAt).getTime() < now;
                return (
                  <li key={action.id} className="flex items-center gap-3 py-2.5">
                    {done ? (
                      <CheckCircle2 className="size-4 shrink-0 text-success-600" aria-label="Done" />
                    ) : (
                      <Circle className="size-4 shrink-0 text-subtle-foreground" aria-label="Open" />
                    )}
                    <p className={cn("min-w-0 flex-1 text-body font-medium", done ? "text-muted-foreground" : "text-foreground")}>{action.title}</p>
                    <span className={cn("shrink-0 text-caption tabular-nums", late ? "font-medium text-danger-700" : "text-muted-foreground")}>
                      {done ? "Done" : action.dueAt ? showTime(action.dueAt, { month: "short", day: "numeric" }) : "No date"}
                    </span>
                    {action.ownerName ? <Avatar name={action.ownerName} size="xs" title={action.ownerName} /> : <span className="text-caption text-warning-700">No owner</span>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-3 text-body text-muted-foreground">No actions were agreed.</p>
          )}
        </div>
      </div>

      {permissions.isHost ? (
        <div className="mt-6 space-y-5">
          {checklist.length > 0 ? (
            <div className="rounded-lg bg-warning-50 px-4 py-3 text-[13px] leading-5 text-warning-700">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="size-3.5" aria-hidden="true" />
                Still loose
              </p>
              <ul className="mt-1 flex flex-wrap gap-x-5">
                {checklist.map((entry) => (
                  <li key={entry.label}>
                    {entry.label}: <span className="font-medium tabular-nums">{entry.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {editing ? (
          <div className="space-y-2">
            <label htmlFor="outcome-summary" className="text-xs font-medium text-muted-foreground">
              Summary for everyone in the meeting
            </label>
            <textarea
              id="outcome-summary"
              rows={3}
              value={summary}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="What was decided, and what happens next?"
              className="w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
              maxLength={8000}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void completeReview()}
                className={buttonVariants({ size: "sm" })}
              >
                <ClipboardCheck className="size-3.5" aria-hidden="true" />
                {reviewed ? "Update review" : "Complete review"}
              </button>
              <button
                type="button"
                onClick={() => void draftFollowUp()}
                disabled={drafting}
                className={buttonVariants({ variant: "outline", size: "sm" })}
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
            <p className="text-caption text-muted-foreground">
              Nothing is sent. The recap becomes a draft in your Inbox, or text to copy if no mailbox is connected.
            </p>
            {recap ? (
              <div className="space-y-2 rounded-lg border p-3">
                <p className="text-[13px] font-semibold">{recap.subject}</p>
                <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap font-sans text-[13px] leading-5 text-foreground">{recap.text}</pre>
                <button
                  type="button"
                  onClick={() => void copyText(`${recap.subject}\n\n${recap.text}`).then(setCopied)}
                  className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-surface-strong"
                >
                  {copied ? "Copied" : "Copy the recap"}
                </button>
              </div>
            ) : null}
          </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
