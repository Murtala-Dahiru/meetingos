"use client";

import { AiPreferenceSettings } from "@/components/settings/ai-preferences";
import { SettingsStatus } from "@/components/settings/ui";
import * as React from "react";
import {
  Activity,
  Database,
  FileText,
  Plug,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
  History,
  MessageSquareText,
  Search as SearchIcon,
  SlidersHorizontal,
} from "lucide-react";
import { PersonTrigger } from "@/components/people/person-popover";
import { personOfHref } from "@/lib/people/identity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LocalTime } from "@/components/ui/local-time";
import { useToast } from "@/components/ui/toast";
import { CopilotChat } from "@/components/intelligence/copilot-chat";
import {
  SOURCE_TYPE_OPTIONS,
  formatDateLabel,
  type SearchHit,
} from "@/lib/ai/client";
import { showTime } from "@/lib/display-clock";
import { cn } from "@/lib/utils";

/**
 * Intelligence Hub — the fifth primary module (route /memory).
 * Ask MeetingOS · Search · Connected Memory · Activity · Settings.
 */

interface MemoryStatusData {
  bySource: Record<string, number>;
  total: number;
  lastIndexedAt: string | null;
  pendingJobs: number;
  failedJobs: { kind: string; paramId: string | null; error: string; updatedAt: string }[];
}

interface PreferencesData {
  responseLength: string;
  briefingStyle: string;
  language: string;
  memoryEnabled: boolean;
}

const INTEL_TOOLS = [
  { value: "ask", label: "Ask", icon: MessageSquareText },
  { value: "search", label: "Search records", icon: SearchIcon },
  { value: "memory", label: "Connected memory", icon: Database },
  { value: "activity", label: "Activity", icon: History },
  { value: "settings", label: "Preferences", icon: SlidersHorizontal },
] as const;

/**
 * Intelligence — a research workspace, not a chat page. Left: the tools
 * (ask, search, memory, activity, preferences). Centre: the work. For Ask, a
 * right-hand grounding panel shows exactly what answers can draw on, from the
 * live memory index — so trust is visible, not claimed.
 */
export function IntelligenceView() {
  return (
    <Tabs defaultValue="ask" orientation="vertical" className="flex min-h-[calc(100svh-var(--chrome-h)-3.5rem)] flex-col md:min-h-[calc(100svh-var(--chrome-h))] lg:flex-row">
      <aside className="shrink-0 border-b px-4 pb-3 pt-5 lg:w-60 lg:border-b-0 lg:border-r lg:px-3">
        <div className="px-2.5">
          <h1 className="text-title-3 font-semibold text-foreground">Intelligence</h1>
          <p className="mt-0.5 text-caption text-muted-foreground">Grounded in records you can access.</p>
        </div>
        <TabsList className="mt-4 flex w-full flex-row items-stretch gap-0.5 overflow-x-auto border-b-0 [scrollbar-width:none] lg:flex-col lg:overflow-visible">
          {INTEL_TOOLS.map((tool) => (
            <TabsTrigger
              key={tool.value}
              value={tool.value}
              className="h-8 shrink-0 justify-start gap-2.5 rounded-md px-2.5 py-0 text-[13px] after:hidden data-[state=active]:bg-surface-strong data-[state=active]:text-foreground [&_svg]:text-subtle-foreground data-[state=active]:[&_svg]:text-brand-600"
            >
              <tool.icon aria-hidden="true" />
              {tool.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabsContent value="ask" className="mt-0 flex min-h-0 flex-1">
          <AskPanel />
        </TabsContent>
        <TabsContent value="search" className="mt-0 min-h-0 flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <SearchPanel />
        </TabsContent>
        <TabsContent value="memory" className="mt-0 min-h-0 flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <MemoryPanel />
        </TabsContent>
        <TabsContent value="activity" className="mt-0 min-h-0 flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <ActivityPanel />
        </TabsContent>
        <TabsContent value="settings" className="mt-0 min-h-0 flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <SettingsPanel />
        </TabsContent>
      </div>
    </Tabs>
  );
}

/* ─── Ask ──────────────────────────────────────────────────────────────────── */

function AskPanel() {
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<MemoryStatusData | null>(null);
  const [memoryEnabled, setMemoryEnabled] = React.useState<boolean | null>(null);
  const [providerAvailable, setProviderAvailable] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    let active = true;
    void fetch("/api/ai/memory")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!active || !data?.ok) return;
        setStatus(data.status);
        setMemoryEnabled(data.memoryEnabled);
        setProviderAvailable(data.providerAvailable);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const sources = status ? Object.entries(status.bySource).sort((a, b) => b[1] - a[1]) : [];

  return (
    <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex h-[calc(100svh-var(--chrome-h)-8rem)] min-h-[20rem] max-md:h-[calc(100svh-var(--chrome-h)-11.5rem)] flex-col lg:h-[calc(100svh-var(--chrome-h)-1px)] lg:min-h-[28rem]">
        <CopilotChat
          context={{ contextType: "global", contextId: null, label: "all your records" }}
          conversationId={conversationId}
          onConversationIdChange={setConversationId}
        />
      </div>

      <aside aria-label="What answers are grounded in" className="hidden border-l px-5 py-5 xl:block">
        <h2 className="text-[13px] font-semibold text-foreground">Grounding</h2>
        <p className="mt-1 text-caption text-muted-foreground">
          Answers cite these records. Anything outside them is reported as unknown.
        </p>

        <div className="mt-4 space-y-1">
          {status === null ? (
            <div className="space-y-2" role="status" aria-label="Loading sources">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-5 animate-pulse rounded bg-surface-strong/70" />
              ))}
            </div>
          ) : sources.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              Nothing indexed yet. The index builds automatically the first time you ask.
            </p>
          ) : (
            <dl className="space-y-1">{sources.map(([type, count]) => (
              <div key={type} className="flex items-center justify-between gap-3 py-1 text-[13px]">
                <dt className="text-foreground">{labelFor(type)}</dt>
                <dd className="tabular-nums text-muted-foreground">{count}</dd>
              </div>
            ))}</dl>
          )}
        </div>

        <div className="mt-5 space-y-2 border-t pt-4 text-caption text-muted-foreground">
          <p className="flex items-center gap-2">
            <span className={cn("size-1.5 rounded-full", memoryEnabled === false ? "bg-warning-500" : "bg-success-500")} aria-hidden="true" />
            {memoryEnabled === false ? "Memory is off — answers use live records only" : "Memory on"}
          </p>
          {providerAvailable === false ? (
            <p className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-warning-500" aria-hidden="true" />
              AI provider not configured on this server
            </p>
          ) : null}
          {status?.lastIndexedAt ? (
            <p>
              Last indexed{" "}
              <LocalTime iso={status.lastIndexedAt} options={{ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} />
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

/* ─── Search ───────────────────────────────────────────────────────────────── */

function SearchPanel() {
  const [query, setQuery] = React.useState("");
  const [types, setTypes] = React.useState<string[]>([]);
  const [hits, setHits] = React.useState<SearchHit[] | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [searched, setSearched] = React.useState("");
  const [durationMs, setDurationMs] = React.useState<number | null>(null);
  const [excluded, setExcluded] = React.useState<string[]>([]);
  const { toast } = useToast();

  const run = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!query.trim() || searching) return;
    setSearching(true);
    try {
      const response = await fetch("/api/ai/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: query.trim(),
          ...(types.length > 0 ? { sourceTypes: types } : {}),
        }),
      });
      const data = await response.json();
      if (data.ok) {
        setHits(data.hits);
        setSearched(query.trim());
        setDurationMs(data.durationMs ?? null);
      } else {
        toast({ title: "Search failed", description: data.message, variant: "danger" });
      }
    } catch {
      toast({ title: "Search failed", description: "The server could not be reached.", variant: "danger" });
    } finally {
      setSearching(false);
    }
  };

  const exclude = async (hit: SearchHit) => {
    const response = await fetch("/api/ai/memory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "exclude", sourceType: hit.sourceType, sourceId: hit.sourceId }),
    }).catch(() => null);
    if (response?.ok) {
      setExcluded((prev) => [...prev, `${hit.sourceType}:${hit.sourceId}`]);
      setHits((prev) => prev?.filter((h) => !(h.sourceType === hit.sourceType && h.sourceId === hit.sourceId)) ?? null);
      toast({ title: "Excluded from memory", description: `"${hit.title}" will no longer be indexed or searchable.`, variant: "success" });
    } else {
      toast({ title: "Could not exclude", variant: "danger" });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={run} className="flex gap-2">
        <div className="max-w-xl flex-1">
          <Input
            type="search"
            role="searchbox"
            aria-label="Search your memory"
            placeholder="Search meetings, decisions, actions, notes, emails…"
            leadingIcon={<Search />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={!query.trim() || searching}>
          {searching ? <RefreshCw className="animate-spin" aria-hidden="true" /> : <Search aria-hidden="true" />}
          Search
        </Button>
      </form>

      <div className="flex flex-wrap gap-1.5">
        {SOURCE_TYPE_OPTIONS.map((option) => {
          const active = types.includes(option.value);
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() =>
                setTypes((prev) =>
                  prev.includes(option.value)
                    ? prev.filter((t) => t !== option.value)
                    : [...prev, option.value],
                )
              }
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                active
                  ? "border-brand-300 bg-brand-50 text-brand-700"
                  : "border-border bg-surface text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {hits === null ? (
        <Card>
          <CardContent className="pt-6">
            <EmptyState
              icon={Search}
              title="Search across everything you've done"
              description="Keyword and phrase search over your authorized meetings, decisions, actions, notes, documents, transcripts, emails and events — with natural date phrases like “next week”."
            />
          </CardContent>
        </Card>
      ) : hits.length === 0 ? (
        <Card>
          <CardContent className="pt-6">
            <EmptyState
              icon={Search}
              title={`No matches for “${searched}”`}
              description="Try fewer words, or check the source filters above. The Copilot tab can also answer questions directly."
            />
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-subtle-foreground">
            {hits.length} {hits.length === 1 ? "result" : "results"}
            {durationMs !== null ? ` · ${durationMs} ms` : ""}
            {" · "}exact matches rank first
          </p>
          {hits.map((hit) => {
            const key = `${hit.sourceType}:${hit.sourceId}`;
            return (
              <Card key={key} className="transition-colors hover:border-brand-200">
                <CardContent className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="neutral">{labelFor(hit.sourceType)}</Badge>
                      {hit.via === "structured" && <Badge variant="brand">exact</Badge>}
                      {hit.dateIso && (
                        <span className="text-xs text-subtle-foreground">{formatDateLabel(hit.dateIso)}</span>
                      )}
                    </div>
                    {personOfHref(hit.url) ? (
                      <PersonTrigger person={personOfHref(hit.url)!} name={hit.title} className="mt-1.5 block text-sm font-medium text-foreground hover:text-brand-700 hover:underline">{hit.title}</PersonTrigger>
                    ) : (
                      <a href={hit.url} className="mt-1.5 block text-sm font-medium text-foreground hover:text-brand-700 hover:underline">
                        {hit.title}
                      </a>
                    )}
                    {hit.excerpt && (
                      <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                        {hit.excerpt}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1 sm:flex-col sm:items-end">
                    <Button variant="outline" size="sm" onClick={() => { window.location.href = hit.url; }}>
                      Open
                    </Button>
                    {excluded.includes(key) ? (
                      <Badge variant="success">excluded</Badge>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => exclude(hit)}
                        title="Exclude this source from memory"
                      >
                        Exclude
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function labelFor(sourceType: string): string {
  return SOURCE_TYPE_OPTIONS.find((o) => o.value === sourceType)?.label ?? sourceType;
}

/* ─── Connected Memory ─────────────────────────────────────────────────────── */

function MemoryPanel() {
  const [status, setStatus] = React.useState<MemoryStatusData | null>(null);
  const [memoryEnabled, setMemoryEnabled] = React.useState(true);
  const [providerAvailable, setProviderAvailable] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirmWipe, setConfirmWipe] = React.useState(false);
  const { toast } = useToast();

  const load = React.useCallback(async () => {
    const response = await fetch("/api/ai/memory").catch(() => null);
    if (!response?.ok) return;
    const data = await response.json();
    if (data.ok) {
      setStatus(data.status);
      setMemoryEnabled(data.memoryEnabled);
      setProviderAvailable(data.providerAvailable);
    }
  }, []);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount data loading
    void load();
  }, [load]);

  const reindex = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/ai/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reindex" }),
      });
      const data = await response.json();
      if (data.ok) {
        setStatus(data.status);
        toast({ title: "Memory reindexed", description: `${data.status.total} sources indexed.`, variant: "success" });
      } else {
        toast({ title: "Reindex failed", description: data.message, variant: "danger" });
      }
    } finally {
      setBusy(false);
    }
  };

  const wipe = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/ai/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "wipe" }),
      });
      const data = await response.json();
      if (data.ok) {
        setStatus(data.status);
        setConfirmWipe(false);
        toast({ title: "Memory cleared", description: "All indexed content was deleted. It will rebuild when you re-enable memory.", variant: "success" });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Database className="size-4 text-brand-500" aria-hidden="true" />
            Index status
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {status === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(status.bySource).length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nothing indexed yet — ask the Copilot once and the index builds automatically.
                  </p>
                ) : (
                  Object.entries(status.bySource)
                    .sort((a, b) => b[1] - a[1])
                    .map(([type, count]) => (
                      <Badge key={type} variant="neutral" size="md">
                        {labelFor(type)}: {count}
                      </Badge>
                    ))
                )}
              </div>
              <div className="flex flex-col gap-1 text-xs text-subtle-foreground">
                <span className="flex items-center gap-1.5">
                  {memoryEnabled ? (
                    <Badge variant="success">Memory on</Badge>
                  ) : (
                    <Badge variant="warning">Memory off — not indexing, not retrieving</Badge>
                  )}
                </span>
                <span>
                  {status.total} indexed sources
                  {status.lastIndexedAt ? ` · last update ${formatDateLabel(status.lastIndexedAt)}` : ""}
                  {status.pendingJobs > 0 ? ` · ${status.pendingJobs} update job(s) queued` : ""}
                </span>
              </div>
              {status.failedJobs.length > 0 && (
                <div className="rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-700">
                  <p className="flex items-center gap-1.5 font-medium">
                    <TriangleAlert className="size-3.5" aria-hidden="true" />
                    {status.failedJobs.length} indexing job(s) failed
                  </p>
                  <p className="mt-1 line-clamp-2">{status.failedJobs[0]?.error || "Unknown error"}</p>
                </div>
              )}
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={reindex} disabled={busy}>
                  <RefreshCw className={busy ? "animate-spin" : ""} aria-hidden="true" />
                  Rebuild index
                </Button>
                <Button variant="ghost" size="sm" className="text-danger-700" onClick={() => setConfirmWipe(true)} disabled={busy || status.total === 0}>
                  <Trash2 aria-hidden="true" />
                  Clear memory
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-brand-500" aria-hidden="true" />
              What memory holds — and what it never sees
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm text-muted-foreground">
            <p>
              Your connected memory indexes the records you can already open: meetings you own or
              participate in (agenda, decisions, actions, shared notes, documents, transcripts),
              your inbox messages, your calendar events and your contacts.
            </p>
            <p>
              Other people&apos;s private notes, internal records of meetings you are not part of, and
              anything you exclude stays out — and access is re-checked at query time, so revoked
              access disappears immediately.
            </p>
            <p className="flex items-center gap-1.5 border-t pt-3 text-xs text-subtle-foreground">
              <Plug className="size-3.5" aria-hidden="true" />
              {providerAvailable === null
                ? "Checking AI provider…"
                : providerAvailable
                  ? "AI provider: connected (z-ai gateway, server-side only)"
                  : "AI provider: not configured — Copilot answers are unavailable until it is"}
            </p>
          </CardContent>
        </Card>

        <ConfirmDialog
          open={confirmWipe}
          onOpenChange={setConfirmWipe}
          title="Clear all connected memory?"
          description="Every indexed source is deleted from the search index. Your original meetings, emails and events are untouched. The index rebuilds from your records when memory is enabled."
          confirmLabel="Clear memory"
          tone="danger"
          loading={busy}
          onConfirm={wipe}
        />
      </div>
    </div>
  );
}

/* ─── Activity ─────────────────────────────────────────────────────────────── */

interface ActivityItem {
  id: string;
  feature: string;
  action: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

function ActivityPanel() {
  const [items, setItems] = React.useState<ActivityItem[] | null>(null);
  const [usageToday, setUsageToday] = React.useState(0);

  React.useEffect(() => {
    void (async () => {
      const response = await fetch("/api/ai/preferences").catch(() => null);
      if (!response?.ok) return;
      const data = await response.json();
      if (data.ok) {
        setItems(data.activity);
        setUsageToday(data.usageToday ?? 0);
      }
    })();
  }, []);

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="size-4 text-brand-500" aria-hidden="true" />
            AI activity history
          </CardTitle>
        </CardHeader>
        <CardContent>
          {items === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : items.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="No AI activity yet"
              description="When you ask the Copilot, search, or generate briefs, the actions appear here — including which sources were used."
            />
          ) : (
            <ol className="flex flex-col gap-3">
              {items.map((item) => (
                <li key={item.id} className="flex items-start gap-3 border-b pb-3 last:border-b-0 last:pb-0">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
                    <FileText className="size-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-foreground">
                      <span className="font-medium">{featureLabel(item.feature)}</span>
                      {" — "}
                      {actionLabel(item.action)}
                      {typeof item.detail.query === "string" && (
                        <span className="text-muted-foreground"> “{String(item.detail.query).slice(0, 80)}”</span>
                      )}
                      {Array.isArray(item.detail.sources) && (
                        <span className="text-muted-foreground"> · {item.detail.sources.length} sources cited</span>
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-subtle-foreground">
                      {showTime(item.createdAt, { dateStyle: "medium", timeStyle: "short" })}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-subtle-foreground">
        {usageToday} AI request{usageToday === 1 ? "" : "s"} used today. Daily limits keep provider
        costs bounded for every account.
      </p>
    </div>
  );
}

function featureLabel(feature: string): string {
  const map: Record<string, string> = {
    copilot: "Copilot",
    search: "Search",
    brief: "Meeting brief",
    summary: "Meeting summary",
    catchup: "Live catch-up",
    draft: "Draft",
    action: "Safe action",
    memory: "Memory",
  };
  return map[feature] ?? feature;
}

function actionLabel(action: string): string {
  return action.replaceAll("-", " ");
}

/* ─── Settings ─────────────────────────────────────────────────────────────── */

/** The same controls as in Settings, on the same record. */
function SettingsPanel() {
  const [prefs, setPrefs] = React.useState<PreferencesData | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    void fetch("/api/ai/preferences")
      .then((response) => response.json())
      .then((data: { ok: boolean; preferences: PreferencesData }) => (data.ok ? setPrefs(data.preferences) : setFailed(true)))
      .catch(() => setFailed(true));
  }, []);
  if (!prefs) return <p className="text-sm text-muted-foreground">{failed ? "Your preferences can't be loaded. Try again in a moment." : "Loading…"}</p>;
  return <div className="max-w-3xl space-y-10"><AiPreferenceSettings initial={prefs} /><SettingsStatus /></div>;
}
