"use client";

import * as React from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Daily inbox briefing (Part 4.5): a grounded, freshness-labeled digest shown
 * at the top of the Priority view. Generated on demand, cached against the
 * underlying data, and explicit about sync staleness.
 */
export function BriefingCard() {
  const [state, setState] = React.useState<{
    loading: boolean;
    narrative: string | null;
    engine: "llm" | "extractive" | null;
    staleAccounts: string[];
    error: string | null;
  }>({ loading: true, narrative: null, engine: null, staleAccounts: [], error: null });
  const [open, setOpen] = React.useState(true);

  React.useEffect(() => {
    const controller = new AbortController();
    fetch("/api/inbox/ai/briefing", { method: "POST", signal: controller.signal })
      .then(async (response) => response.json().catch(() => null))
      .then((payload: {
        ok?: boolean;
        narrative?: string;
        engine?: "llm" | "extractive";
        input?: { accounts: { emailAddress: string; isStale: boolean }[] };
        message?: string;
      } | null) => {
        if (!payload?.ok) {
          setState({ loading: false, narrative: null, engine: null, staleAccounts: [], error: payload?.message ?? "Briefing unavailable right now." });
          return;
        }
        setState({
          loading: false,
          narrative: payload.narrative ?? "",
          engine: payload.engine ?? null,
          staleAccounts: (payload.input?.accounts ?? []).filter((account) => account.isStale).map((account) => account.emailAddress),
          error: null,
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  return (
    <div className="rounded-xl border border-brand-200 bg-brand-50/60">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <Sparkles className="size-3.5 shrink-0 text-brand-600" aria-hidden="true" />
        <span className="text-xs font-semibold text-brand-700">Today&apos;s briefing</span>
        <ChevronDown className={cn("ml-auto size-3.5 text-brand-600 transition-transform", !open && "-rotate-90")} aria-hidden="true" />
      </button>
      {open ? (
        <div className="px-3 pb-2.5">
          {state.loading ? (
            <p className="text-xs text-muted-foreground">Preparing your briefing…</p>
          ) : state.error ? (
            <p className="text-xs text-muted-foreground">{state.error}</p>
          ) : (
            <>
              <p className="text-xs leading-relaxed text-foreground">{state.narrative}</p>
              <p className="mt-1.5 text-2xs text-subtle-foreground">
                {state.engine === "llm" ? "AI-generated" : "Deterministic"} from your synchronized data
                {state.staleAccounts.length > 0
                  ? ` · sync may be behind for ${state.staleAccounts.join(", ")}`
                  : ""}
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
