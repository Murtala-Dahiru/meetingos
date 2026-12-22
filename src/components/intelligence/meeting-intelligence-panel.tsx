"use client";

import * as React from "react";
import {
  Brain,
  CheckCircle2,
  Circle,
  Lightbulb,
  RefreshCw,
  Sparkles,
  Square,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Meeting intelligence panel — preparation brief, readiness checks, live
 * suggestions, catch-up and post-meeting summary for one meeting. Mounted in
 * the workspace side rail (same canonical record as the Passport).
 */

interface IntelData {
  meeting: {
    id: string;
    title: string;
    status: string;
    isLive: boolean;
    seriesTitle: string | null;
  };
  readiness: { id: string; label: string; ok: boolean; detail: string }[];
  suggestions: { id: string; kind: string; text: string }[];
  transcriptAvailable: boolean;
  brief: { text?: string } | null;
  summary: { text?: string } | null;
  providerAvailable?: boolean;
}

export function MeetingIntelligencePanel({ meetingId }: { meetingId: string }) {
  const [intel, setIntel] = React.useState<IntelData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"brief" | "summary" | "catchup" | null>(null);
  const [generated, setGenerated] = React.useState<{ brief?: string; catchup?: string; catchupNote?: string; summary?: string }>({});
  const [aiUnavailable, setAiUnavailable] = React.useState(false);

  const load = React.useCallback(async () => {
    const response = await fetch(`/api/ai/meetings/${meetingId}/intel`).catch(() => null);
    if (!response) return;
    if (response.status === 401) {
      setError("Sign in to use meeting intelligence.");
      return;
    }
    if (response.status === 403) {
      setError("You don't have access to AI features for this meeting.");
      return;
    }
    const data = await response.json();
    if (data.ok) {
      setIntel(data.intel);
      setAiUnavailable(data.intel.providerAvailable === false);
    }
  }, [meetingId]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount data loading
    void load();
  }, [load]);

  const run = async (action: "brief" | "summary" | "catchup") => {
    if (busy) return;
    setBusy(action);
    setError(null);
    try {
      const response = await fetch(`/api/ai/meetings/${meetingId}/intel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await response.json();
      if (!data.ok) {
        setError(data.message ?? "The request failed.");
        if (data.code === "ai-unavailable") setAiUnavailable(true);
        return;
      }
      if (action === "brief") setGenerated((prev) => ({ ...prev, brief: data.brief }));
      if (action === "summary") setGenerated((prev) => ({ ...prev, summary: data.summary }));
      if (action === "catchup") setGenerated((prev) => ({ ...prev, catchup: data.catchup, catchupNote: data.message }));
      void load();
    } catch {
      setError("The request was interrupted. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  if (error && !intel) {
    return (
      <div className="rounded-xl border bg-background p-3 text-sm text-muted-foreground shadow-xs">
        {error}
      </div>
    );
  }

  const isEnded = intel?.meeting.status === "completed";
  const briefText = generated.brief ?? intel?.brief?.text ?? null;
  const summaryText = generated.summary ?? intel?.summary?.text ?? null;

  return (
    <div className="space-y-4 rounded-xl border bg-background p-3 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Sparkles className="size-4 text-brand-500" aria-hidden="true" />
          Meeting intelligence
        </h3>
        {intel?.meeting.isLive && <Badge variant="danger">live</Badge>}
      </div>

      {aiUnavailable ? (
        <p className="text-sm text-muted-foreground">
          The AI provider is not configured on this server — briefs and summaries are unavailable.
          Readiness checks and suggestions below still work (they are computed from your records).
        </p>
      ) : null}

      {/* Readiness — deterministic, always available */}
      {intel && (
        <div>
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Readiness
          </p>
          <ul className="space-y-1">
            {intel.readiness.map((check) => (
              <li key={check.id} className="flex items-start gap-2 text-sm">
                {check.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-600" aria-hidden="true" />
                ) : (
                  <Circle className="mt-0.5 size-4 shrink-0 text-warning-600" aria-hidden="true" />
                )}
                <span className={cn(check.ok ? "text-muted-foreground" : "text-foreground")}>
                  {check.label}
                  <span className="block text-xs text-subtle-foreground">{check.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Suggestions — deterministic */}
      {intel && intel.suggestions.length > 0 && (
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <Lightbulb className="size-3.5" aria-hidden="true" />
            Suggestions
          </p>
          <ul className="space-y-1.5">
            {intel.suggestions.map((s) => (
              <li key={s.id} className="rounded-lg border bg-surface px-2.5 py-1.5 text-sm text-muted-foreground">
                {s.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => run("brief")} disabled={!!busy || aiUnavailable}>
          <RefreshCw className={busy === "brief" ? "animate-spin" : ""} aria-hidden="true" />
          {briefText ? "Regenerate brief" : "Prepare brief"}
        </Button>
        {intel?.meeting.isLive && (
          <Button size="sm" variant="outline" onClick={() => run("catchup")} disabled={!!busy || aiUnavailable}>
            <Square className="size-3.5" aria-hidden="true" />
            Catch me up
          </Button>
        )}
        {isEnded && (
          <Button size="sm" variant="outline" onClick={() => run("summary")} disabled={!!busy || aiUnavailable}>
            <RefreshCw className={busy === "summary" ? "animate-spin" : ""} aria-hidden="true" />
            {summaryText ? "Regenerate summary" : "Generate summary"}
          </Button>
        )}
      </div>

      {error && intel && <p className="text-sm text-danger-600">{error}</p>}

      {/* Generated outputs */}
      {busy === "brief" && !briefText && <Thinking label="Reading the series history, decisions and open items…" />}
      {briefText && (
        <GeneratedBlock title="Preparation brief" text={briefText} />
      )}
      {busy === "catchup" && !generated.catchup && <Thinking label="Reviewing notes, decisions and transcript so far…" />}
      {generated.catchupNote && !generated.catchup && (
        <p className="text-sm text-muted-foreground">{generated.catchupNote}</p>
      )}
      {generated.catchup && <GeneratedBlock title="Catch-up" text={generated.catchup} />}
      {busy === "summary" && !summaryText && <Thinking label="Composing the summary from the meeting records…" />}
      {summaryText && <GeneratedBlock title="Meeting summary" text={summaryText} />}

      {intel && !intel.transcriptAvailable && (
        <p className="border-t pt-2 text-[11px] leading-relaxed text-subtle-foreground">
          No transcript exists for this meeting — AI features use agenda, notes, decisions and
          actions instead. Transcription runs only when a host records and transcribes the call.
        </p>
      )}
    </div>
  );
}

function Thinking({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <span className="size-1.5 animate-pulse rounded-full bg-brand-500" />
      {label}
    </p>
  );
}

function GeneratedBlock({ title, text }: { title: string; text: string }) {
  const [expanded, setExpanded] = React.useState(true);
  return (
    <div className="border-t pt-3">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
        aria-expanded={expanded}
      >
        <Brain className="size-3.5 text-brand-500" aria-hidden="true" />
        {title}
        <span aria-hidden="true" className="text-subtle-foreground">{expanded ? "▴" : "▾"}</span>
      </button>
      {expanded && (
        <div className="mt-2 space-y-1.5 text-sm leading-relaxed text-foreground">
          {text.split("\n").map((line, i) => {
            const trimmed = line.trim();
            if (!trimmed) return null;
            if (/^#{1,3}\s/.test(trimmed)) {
              return (
                <p key={i} className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {trimmed.replace(/^#{1,3}\s/, "")}
                </p>
              );
            }
            if (/^[-•*]\s/.test(trimmed)) {
              return (
                <p key={i} className="flex gap-2 pl-1 text-muted-foreground">
                  <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" aria-hidden="true" />
                  {trimmed.replace(/^[-•*]\s/, "")}
                </p>
              );
            }
            return <p key={i}>{trimmed}</p>;
          })}
        </div>
      )}
      <p className="mt-2 text-[11px] text-subtle-foreground">
        AI-generated from your meeting records — decisions are authoritative only in the Decisions panel.
      </p>
    </div>
  );
}
