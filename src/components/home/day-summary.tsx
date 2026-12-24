"use client";

import * as React from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { useHome, usePart } from "@/components/home/use-home";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccount } from "@/lib/account-context";
import { summarize } from "@/lib/home/model";
import { cn } from "@/lib/utils";

/** The day in two sentences, counted from records; and, if asked, in a paragraph by AI. */
export function DaySummary() {
  return (
    <React.Suspense fallback={<Skeleton className="mt-2.5 h-5 w-full max-w-xl" />}>
      <Sentences />
    </React.Suspense>
  );
}

const inline = "font-medium text-foreground underline decoration-border-strong underline-offset-4 transition-colors hover:decoration-foreground";

function Sentences() {
  const { frame, now, clock } = useHome();
  const day = usePart("day");
  const focus = usePart("focus");
  const briefing = useBriefing(clock.hour12);
  const pieces = summarize({ day: day.ok ? day.data : null, focus: focus.ok ? focus.data : null, now, time: clock.time });
  return (
    <div className="mt-1.5 max-w-3xl">
      <p className="text-pretty text-subtitle leading-7 text-muted-foreground">
        {pieces.map((piece, index) =>
          piece.href ? (
            <Link key={index} href={piece.href} className={inline}>
              {piece.text}
            </Link>
          ) : (
            <React.Fragment key={index}>{piece.text}</React.Fragment>
          ),
        )}{" "}
        {frame.aiConfigured ? (
          <button
            type="button"
            onClick={() => void briefing.write()}
            disabled={briefing.busy}
            className="inline-flex items-center gap-1.5 rounded-sm align-baseline text-body font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 disabled:opacity-60"
          >
            <Sparkles className={cn("size-3.5", briefing.busy && "animate-pulse")} aria-hidden="true" />
            {briefing.busy ? "Writing…" : briefing.saved ? "Write it again" : "Brief me"}
          </button>
        ) : null}
      </p>
      {briefing.saved?.text ? (
        <div className="mt-3 border-l-2 border-brand-300 pl-4">
          <p className="whitespace-pre-line text-body leading-6 text-foreground">
            <Cited text={briefing.saved.text} citations={briefing.saved.citations} />
          </p>
          <p className="mt-1.5 text-caption text-subtle-foreground">Written by AI at {clock.time(briefing.saved.at)} from what is on this page. Check the linked records before acting on it.</p>
        </div>
      ) : null}
      {briefing.message ? (
        <p role="status" className="mt-2 text-[13px] text-muted-foreground">
          {briefing.message}
        </p>
      ) : null}
    </div>
  );
}

interface Saved {
  text: string | null;
  citations: { ref: string; title: string; href: string }[];
  at: string;
}

/** [S3] becomes a link to the record it stands for; anything unknown is left out. */
function Cited({ text, citations }: Pick<Saved, "citations"> & { text: string }) {
  return text.split(/(\[S\d+\])/).map((piece, index) => {
    const ref = /^\[(S\d+)\]$/.exec(piece)?.[1];
    if (!ref) return piece;
    const source = citations.find((item) => item.ref === ref);
    return source ? (
      <Link key={index} href={source.href} title={source.title} aria-label={`Source: ${source.title}`} className="mx-0.5 rounded bg-brand-50 px-1 align-[1px] text-2xs font-semibold text-brand-700 hover:bg-brand-100">
        {ref.slice(1)}
      </Link>
    ) : null;
  });
}

/** Kept for half an hour, so a reload doesn't write it again. Per account and organization. */
const KEEP_MS = 30 * 60_000;
function useBriefing(hour12: boolean) {
  const account = useAccount();
  const key = `meetingos:home-briefing:v2:${account?.id ?? ""}:${account?.activeOrganization.organizationId ?? ""}`;
  const [state, setState] = React.useState<{ saved: Saved | null; busy: boolean; message: string | null }>({ saved: null, busy: false, message: null });

  React.useEffect(() => {
    let saved: Saved | null = null;
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(key) ?? "null") as Saved | null;
      if (stored && Date.now() - Date.parse(stored.at) < KEEP_MS) saved = stored;
    } catch {
      // Nothing usable was kept.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read after mount, the server can't
    setState({ saved, busy: false, message: null });
  }, [key]);

  const write = async () => {
    setState((current) => ({ ...current, busy: true, message: null }));
    const answer = (await fetch(`/api/ai/briefing?hours=${hour12 ? 12 : 24}`, { method: "POST" })
      .then((response) => response.json())
      .catch(() => null)) as ({ ok: boolean; message?: string } & Partial<Saved>) | null;
    if (!answer?.ok) return setState((current) => ({ ...current, busy: false, message: answer?.message ?? "That didn’t get through. Try again." }));
    if (!answer.text) return setState({ saved: null, busy: false, message: "There is nothing to brief you on: no meetings, nothing due, nothing unread." });
    const saved: Saved = { text: answer.text, citations: answer.citations ?? [], at: new Date().toISOString() };
    try {
      window.sessionStorage.setItem(key, JSON.stringify(saved));
    } catch {
      // It stays on the page until it is left.
    }
    setState({ saved, busy: false, message: null });
  };
  return { ...state, write };
}
