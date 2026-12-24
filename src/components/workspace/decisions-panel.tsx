"use client";

/**
 * The Decision Center — structured decision records with their full
 * lifecycle (propose → discuss → approve/reject/defer), formal approval
 * records, and links to the agenda item, documents and resulting actions.
 * A suggestion never masquerades as a confirmed decision: only explicit
 * approvals (recorded server-side with identity + timestamp) move an
 * approval-gated decision to approved.
 */

import * as React from "react";
import {
  BadgeCheck,
  CheckCircle2,
  ChevronDown,
  Gavel,
  Plus,
  ThumbsDown,
  ThumbsUp,
  Undo2,
} from "lucide-react";
import {
  Chip,
  DECISION_STATUS_TONE,
  EmptyHint,
  IconButton,
  MiniInput,
  MiniTextarea,
  PanelHeader,
} from "@/components/workspace/panel-primitives";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { showTime } from "@/lib/display-clock";
import type { DecisionDTO } from "@/lib/workspace/protocol";

export function DecisionsPanel() {
  const { state } = useWorkspace();
  const { decisions, permissions } = state;
  const [proposing, setProposing] = React.useState(false);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);

  const visible = decisions.filter((decision) => decision.visibility === "open" || permissions.canSeeInternal);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<Gavel className="size-4 text-brand-600" aria-hidden="true" />}
        title="Decisions"
        count={visible.length}
        actions={
          permissions.canProposeDecisions ? (
            <IconButton label="Propose a decision" tone="brand" onClick={() => setProposing((open) => !open)}>
              <Plus className="size-4" aria-hidden="true" />
            </IconButton>
          ) : null
        }
      />

      {proposing ? <ProposeForm onDone={() => setProposing(false)} /> : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <EmptyHint icon={<Gavel className="size-7" aria-hidden="true" />}>
            No decisions yet. A proposal counts once a host approves it, and the record keeps who did and when.
          </EmptyHint>
        ) : (
          <ul className="divide-y">
            {visible.map((decision) => (
              <DecisionRow
                key={decision.id}
                decision={decision}
                expanded={expandedId === decision.id}
                onToggle={() => setExpandedId((current) => (current === decision.id ? null : decision.id))}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const PLAIN =
  "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-surface-strong";

function DecisionRow({ decision, expanded, onToggle }: { decision: DecisionDTO; expanded: boolean; onToggle: () => void }) {
  const { state, mutate } = useWorkspace();
  const { permissions, agenda } = state;
  const approved = decision.status === "approved";
  const decided = ["approved", "rejected", "deferred", "superseded"].includes(decision.status);
  const [note, setNote] = React.useState("");
  const setStatus = (status: "pending-approval" | "under-discussion" | "deferred" | "superseded") =>
    void mutate({ type: "decision.update", decisionId: decision.id, patch: { status } });
  const decide = async (action: "approve" | "reject" | "abstain") => {
    const outcome = await mutate({ type: "decision.approve", decisionId: decision.id, action, note: note.trim() });
    if (outcome.ok) setNote("");
  };

  return (
    <li className="px-3 py-2.5">
      <button type="button" onClick={onToggle} className="flex w-full items-start gap-2 text-left">
        {approved ? (
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-600" aria-hidden="true" />
        ) : (
          <Gavel className="mt-0.5 size-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-medium leading-snug ${decision.status === "rejected" ? "text-muted-foreground line-through" : ""}`}>
            {decision.title}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <Chip tone={DECISION_STATUS_TONE[decision.status] ?? "neutral"}>{decision.status.replace("-", " ")}</Chip>
            {decision.ownerName ? <span>· owner {decision.ownerName}</span> : null}
            {decision.actionCount > 0 ? <Chip tone="sky">{decision.actionCount} action{decision.actionCount > 1 ? "s" : ""}</Chip> : null}
            {decision.visibility === "internal" ? <Chip tone="violet">internal</Chip> : null}
            {decision.approvals.length > 0 ? (
              <span>· {decision.approvals.length} approval{decision.approvals.length > 1 ? "s" : ""}</span>
            ) : null}
          </div>
        </div>
        <ChevronDown className={`mt-1 size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {expanded ? (
        <div className="mt-2 space-y-2.5 pl-6 text-xs">
          {decision.description ? (
            <p className="whitespace-pre-wrap leading-relaxed text-foreground/90">{decision.description}</p>
          ) : null}
          {decision.alternatives ? (
            <div>
              <p className="text-[10px] font-semibold text-muted-foreground">Alternatives considered</p>
              <p className="mt-0.5 whitespace-pre-wrap leading-relaxed text-muted-foreground">{decision.alternatives}</p>
            </div>
          ) : null}
          {decision.rationale ? (
            <div>
              <p className="text-[10px] font-semibold text-muted-foreground">Rationale</p>
              <p className="mt-0.5 whitespace-pre-wrap leading-relaxed text-muted-foreground">{decision.rationale}</p>
            </div>
          ) : null}
          {decision.outcome ? (
            <div>
              <p className="text-[10px] font-semibold text-muted-foreground">Outcome</p>
              <p className="mt-0.5 leading-relaxed text-muted-foreground">{decision.outcome}</p>
            </div>
          ) : null}

          {decision.approvals.length > 0 ? (
            <div>
              <p className="text-[10px] font-semibold text-muted-foreground">Approval record</p>
              <ul className="mt-1 space-y-0.5">
                {decision.approvals.map((approval) => (
                  <li key={approval.id} className="flex items-center gap-1.5 text-muted-foreground">
                    <BadgeCheck
                      className={`size-3.5 ${approval.action === "approve" ? "text-success-600" : approval.action === "reject" ? "text-danger-500" : "text-muted-foreground"}`}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-foreground">{approval.approverName}</span>
                    {{ approve: "approved", reject: "rejected", abstain: "abstained" }[approval.action] ?? approval.action}
                    <span>· {showTime(approval.createdAt, { hour: "2-digit", minute: "2-digit" })}</span>
                    {approval.note ? <span className="italic">“{approval.note}”</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {permissions.canApproveDecisions && !decided ? (
            <div className="space-y-1.5 pt-1">
              <MiniInput value={note} onChange={(event) => setNote(event.target.value)} placeholder="Note for the record (optional)" maxLength={500} className="py-1 text-xs" />
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void decide("approve")}
                  className="inline-flex items-center gap-1 rounded-md bg-success-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-success-500"
                >
                  <ThumbsUp className="size-3" aria-hidden="true" /> Approve
                </button>
                <button
                  type="button"
                  onClick={() => void decide("reject")}
                  className="inline-flex items-center gap-1 rounded-md bg-danger-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-danger-500"
                >
                  <ThumbsDown className="size-3" aria-hidden="true" /> Reject
                </button>
                <button type="button" onClick={() => void decide("abstain")} className={PLAIN}>
                  Abstain
                </button>
                <button type="button" onClick={() => setStatus("deferred")} className={PLAIN}>
                  Defer
                </button>
              </div>
            </div>
          ) : null}
          {permissions.canApproveDecisions && decided ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <button type="button" onClick={() => setStatus(decision.requiresApproval ? "pending-approval" : "under-discussion")} className={PLAIN}>
                <Undo2 className="size-3" aria-hidden="true" /> Reopen
              </button>
              {approved ? (
                <button type="button" onClick={() => setStatus("superseded")} className={PLAIN}>
                  Mark as replaced
                </button>
              ) : null}
            </div>
          ) : null}
          {permissions.canApproveDecisions ? (
            <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                checked={decision.visibility === "internal"}
                onChange={(event) =>
                  void mutate({ type: "decision.update", decisionId: decision.id, patch: { visibility: event.target.checked ? "internal" : "open" } })
                }
                className="size-3.5 accent-brand-600"
              />
              Internal: hidden from guests
            </label>
          ) : decided ? null : (
            <p className="text-[11px] text-muted-foreground">A host approves or rejects this. Until then it is a proposal.</p>
          )}

          {agenda.find((item) => item.id === decision.agendaItemId) ? (
            <p className="text-[11px] text-muted-foreground">
              Linked to agenda: “{agenda.find((item) => item.id === decision.agendaItemId)?.title}”
            </p>
          ) : null}
          <p className="text-[11px] text-muted-foreground">
            Proposed by {decision.proposedByName} · {showTime(decision.createdAt, { dateStyle: "short", timeStyle: "short" })}
          </p>
        </div>
      ) : null}
    </li>
  );
}

function ProposeForm({ onDone }: { onDone: () => void }) {
  const { state, mutate } = useWorkspace();
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [ownerName, setOwnerName] = React.useState("");
  const [alternatives, setAlternatives] = React.useState("");
  const [requiresApproval, setRequiresApproval] = React.useState(true);
  const [agendaItemId, setAgendaItemId] = React.useState(state.workspace.activeAgendaItemId ?? "");
  const [internal, setInternal] = React.useState(false);

  async function propose() {
    const trimmed = title.trim();
    if (!trimmed) return;
    const outcome = await mutate({
      type: "decision.propose",
      title: trimmed,
      description: description.trim(),
      ownerName: ownerName.trim(),
      alternatives: alternatives.trim(),
      requiresApproval,
      visibility: internal ? "internal" : "open",
      agendaItemId: agendaItemId || null,
    });
    if (outcome.ok) onDone();
  }

  return (
    <div className="space-y-2 border-b bg-surface/60 px-3 py-3">
      <MiniInput
        autoFocus
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="For example: Adopt option B for the launch"
        maxLength={200}
      />
      <MiniTextarea
        rows={2}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="What exactly is being decided? (context, scope)"
        maxLength={4000}
      />
      <div className="grid grid-cols-2 gap-2">
        <MiniInput value={ownerName} onChange={(event) => setOwnerName(event.target.value)} placeholder="Owner (accountable)" maxLength={80} />
        <select
          value={agendaItemId}
          onChange={(event) => setAgendaItemId(event.target.value)}
          className="rounded-md border bg-background px-2 py-1.5 text-sm outline-none"
          aria-label="Link to agenda item"
        >
          <option value="">Link to agenda…</option>
          {state.agenda.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title.slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      <MiniTextarea
        rows={2}
        value={alternatives}
        onChange={(event) => setAlternatives(event.target.value)}
        placeholder="Alternatives considered (optional)"
        maxLength={2000}
      />
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={requiresApproval}
          onChange={(event) => setRequiresApproval(event.target.checked)}
          className="size-3.5 accent-brand-600"
        />
        Requires formal approval before it counts as decided
      </label>
      {state.permissions.canSeeInternal ? (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={internal} onChange={(event) => setInternal(event.target.checked)} className="size-3.5 accent-brand-600" />
          Internal: hidden from guests
        </label>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-surface-strong">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void propose()}
          disabled={!title.trim()}
          className="rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-ink-foreground hover:bg-ink-hover disabled:opacity-50"
        >
          Propose
        </button>
      </div>
    </div>
  );
}
