"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  CheckSquare,
  ChevronDown,
  CircleAlert,
  FlaskConical,
  Inbox,
  Keyboard,
  MailPlus,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  Square,
  WifiOff,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { useLocalState } from "@/lib/use-local-state";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import {
  VIEW_LABELS,
  formatRelativeTime,
  type ConversationDetail,
  type ConversationListItem,
  type InboxViewId,
} from "@/lib/inbox/model";
import type { InboxData } from "@/lib/server/inbox/queries";
import type { ProviderRegistration } from "@/lib/inbox/providers/registry";
import type { SessionUser } from "@/lib/server/session";
import { InboxNav } from "@/components/inbox/inbox-nav";
import { ConversationList } from "@/components/inbox/conversation-list";
import { ConversationReader } from "@/components/inbox/conversation-reader";
import { IntelligencePanel } from "@/components/inbox/intelligence-panel";
import { ComposeDialog, type ComposeState } from "@/components/inbox/compose-dialog";
import { ConnectAccountDialog } from "@/components/inbox/connect-account-dialog";
import { FollowUpsView } from "@/components/inbox/follow-ups-view";
import { DraftsView } from "@/components/inbox/drafts-view";
import { BriefingCard } from "@/components/inbox/briefing-card";
import {
  archiveAction,
  connectDevAccountAction,
  markReadAction,
  starAction,
  syncNowAction,
} from "@/app/(app)/inbox/actions";

/**
 * The Universal Inbox workspace: Area B (nav) + Area C (list) + Area D
 * (reader) + Area E (contextual intelligence panel). Responsive: desktop
 * shows all panes; tablet collapses the AI panel into a drawer; mobile uses
 * list-to-detail navigation. Keyboard-first (j/k/e/s/u/r/f/c/ and /).
 */

export interface InboxSearchState {
  q: string;
  accountId: string | null;
  hasAttachment: boolean;
  unreadOnly: boolean;
  starredOnly: boolean;
  from: string | null;
  to: string | null;
}

const STALE_MINUTES = 30;

type ConversationOverlay = Record<string, Partial<ConversationListItem>>;

export function InboxWorkspace({
  user,
  view,
  searchState,
  page,
  data,
  selected,
  requestedConversationId,
  providers,
}: {
  user: SessionUser | null;
  view: InboxViewId;
  searchState: InboxSearchState;
  page: number;
  data: InboxData | null;
  selected: ConversationDetail | null;
  requestedConversationId: string | null;
  providers: ProviderRegistration[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const [searchDraft, setSearchDraft] = React.useState(searchState.q);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [compose, setCompose] = React.useState<ComposeState | null>(null);

  // People → "Send message": open the existing composer prefilled to a contact.
  const composeParam = searchParams.get("compose");
  const composeTo = searchParams.get("to");
  React.useEffect(() => {
    if (composeParam !== "1") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate one-shot open from a People deep link
    setCompose({
      kind: "to",
      conversationId: null,
      draft: composeTo
        ? {
            id: "",
            subject: "",
            to: [composeTo],
            cc: [],
            bcc: [],
            bodyPlain: "",
            state: "draft",
            composeKind: "to",
            conversationId: null,
            updatedAt: new Date().toISOString(),
            scheduledAt: null,
          }
        : undefined,
    });
    // Consume the param so refreshes don't reopen the composer.
    const next = new URLSearchParams(window.location.search);
    next.delete("compose");
    next.delete("to");
    window.history.replaceState(null, "", `/inbox${next.size ? `?${next.toString()}` : ""}`);
  }, [composeParam, composeTo]);
  const [connectOpen, setConnectOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [offline, setOffline] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useLocalState("meetingos:inbox-ai-panel", true);
  const [listWidth, setListWidth] = useLocalState("meetingos:inbox-list-width", 372);
  const [overlay, setOverlay] = React.useState<ConversationOverlay>({});
  const [nowMs] = React.useState(() => Date.now());
  const searchRef = React.useRef<HTMLInputElement>(null);
  const resizing = React.useRef<{ startX: number; startWidth: number } | null>(null);

  const list = React.useMemo(() => {
    if (!data) return [];
    return data.list.map((item) => ({ ...item, ...overlay[item.id] }));
  }, [data, overlay]);

  const activeItem = list.find((item) => item.id === activeId) ?? null;

  /* ─── URL state ──────────────────────────────────────────────────────── */

  const setParams = React.useCallback(
    (patch: Record<string, string | null>, options: { keepPage?: boolean } = {}) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === "") next.delete(key);
        else next.set(key, value);
      }
      if (!options.keepPage) next.delete("page");
      router.push(`/inbox${next.toString() ? `?${next.toString()}` : ""}`, { scroll: false });
    },
    [router, searchParams],
  );

  const openConversation = React.useCallback(
    (id: string) => {
      setActiveId(id);
      setParams({ c: id });
    },
    [setParams],
  );

  /* ─── Debounced search ───────────────────────────────────────────────── */

  React.useEffect(() => {
    if (searchDraft === searchState.q) return;
    const timer = window.setTimeout(() => {
      setParams({ q: searchDraft || null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft, searchState.q, setParams]);

  /* ─── Offline indicator ──────────────────────────────────────────────── */

  React.useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  /* ─── Optimistic triage helpers ──────────────────────────────────────── */

  const applyOptimistic = React.useCallback((ids: string[], patch: Partial<ConversationListItem>) => {
    setOverlay((current) => {
      const next = { ...current };
      for (const id of ids) next[id] = { ...next[id], ...patch };
      return next;
    });
  }, []);

  const clearOptimistic = React.useCallback((ids: string[]) => {
    setOverlay((current) => {
      const next = { ...current };
      for (const id of ids) delete next[id];
      return next;
    });
  }, []);

  const toggleStar = React.useCallback(
    async (item: Pick<ConversationListItem, "id" | "isStarred">) => {
      applyOptimistic([item.id], { isStarred: !item.isStarred });
      const result = await starAction(item.id, !item.isStarred);
      if (!result.ok) toast({ title: "Couldn't update star", description: result.message, variant: "danger" });
      clearOptimistic([item.id]);
    },
    [applyOptimistic, clearOptimistic, toast],
  );

  const markRead = React.useCallback(
    async (ids: string[], isRead: boolean) => {
      applyOptimistic(ids, { isRead });
      const result = await markReadAction(ids, isRead);
      if (!result.ok) toast({ title: "Couldn't update read state", description: result.message, variant: "danger" });
      clearOptimistic(ids);
    },
    [applyOptimistic, clearOptimistic, toast],
  );

  const archive = React.useCallback(
    async (ids: string[], archived: boolean) => {
      applyOptimistic(ids, { isRead: true });
      const result = await archiveAction(ids, archived);
      if (result.ok && result.message) toast({ title: result.message, variant: "success" });
      if (!result.ok) toast({ title: "Couldn't archive", description: result.message, variant: "danger" });
      clearOptimistic(ids);
    },
    [applyOptimistic, clearOptimistic, toast],
  );

  async function syncNow() {
    if (!data?.accounts.length) return;
    setSyncing(true);
    const results = await Promise.all(data.accounts.map((account) => syncNowAction(account.id)));
    setSyncing(false);
    const failed = results.find((result) => !result.ok);
    toast({
      title: failed ? "Sync problem" : "Up to date",
      description: failed?.message ?? results.map((result) => result.message).find(Boolean) ?? "Nothing new.",
      variant: failed ? "danger" : "success",
    });
  }

  /* ─── Keyboard shortcuts ─────────────────────────────────────────────── */

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inTextField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable === true;

      if (event.key === "Escape") {
        if (compose || connectOpen || helpOpen) return; // dialogs handle their own escape
        if (selectionMode) {
          setSelectionMode(false);
          setSelectedIds(new Set());
        }
        return;
      }
      if (inTextField) {
        if (event.key === "Escape" && target instanceof HTMLInputElement) target.blur();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const currentIndex = activeId ? list.findIndex((item) => item.id === activeId) : -1;

      switch (event.key) {
        case "j":
        case "ArrowDown": {
          event.preventDefault();
          const nextIndex = currentIndex < 0 ? 0 : Math.min(currentIndex + 1, list.length - 1);
          if (list[nextIndex]) setActiveId(list[nextIndex]!.id);
          break;
        }
        case "k":
        case "ArrowUp": {
          event.preventDefault();
          const prevIndex = currentIndex < 0 ? 0 : Math.max(currentIndex - 1, 0);
          if (list[prevIndex]) setActiveId(list[prevIndex]!.id);
          break;
        }
        case "Enter":
        case "o": {
          if (activeId) {
            event.preventDefault();
            openConversation(activeId);
          }
          break;
        }
        case "e": {
          if (activeItem) {
            event.preventDefault();
            archive([activeItem.id], !activeItem.isArchived);
          }
          break;
        }
        case "s": {
          if (activeItem) {
            event.preventDefault();
            toggleStar(activeItem);
          }
          break;
        }
        case "u": {
          if (activeItem) {
            event.preventDefault();
            markRead([activeItem.id], !activeItem.isRead);
          }
          break;
        }
        case "r": {
          if (selected || activeItem) {
            event.preventDefault();
            setCompose({ kind: "reply", conversationId: selected?.id ?? activeItem!.id });
          }
          break;
        }
        case "f": {
          if (selected || activeItem) {
            event.preventDefault();
            setCompose({ kind: "forward", conversationId: selected?.id ?? activeItem!.id });
          }
          break;
        }
        case "c": {
          event.preventDefault();
          setCompose({ kind: "to", conversationId: null });
          break;
        }
        case "/": {
          event.preventDefault();
          searchRef.current?.focus();
          searchRef.current?.select();
          break;
        }
        case "?": {
          event.preventDefault();
          setHelpOpen(true);
          break;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeId, activeItem, archive, compose, connectOpen, helpOpen, list, markRead, openConversation, selected, selectionMode, toggleStar]);

  /* ─── Pane resizing (desktop) ────────────────────────────────────────── */

  React.useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      if (!resizing.current) return;
      const width = resizing.current.startWidth + (event.clientX - resizing.current.startX);
      setListWidth(Math.min(560, Math.max(300, width)));
    };
    const onPointerUp = () => {
      resizing.current = null;
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [setListWidth]);

  /* ─── Signed out / zero states ───────────────────────────────────────── */

  if (!user || !data) {
    return (
      <div className="flex min-h-[calc(100svh-3.25rem)] items-center justify-center bg-surface p-6">
        <div className="max-w-md text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600">
            <Inbox className="size-6" aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-display-sm font-semibold tracking-tight text-foreground">
            Sign in to open your inbox
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            The Universal Inbox syncs your connected accounts per user — connect a mailbox and
            every thread, draft, and follow-up stays yours alone.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link href={routes.signIn} className="inline-flex h-9 items-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-brand-700">
              Sign in
            </Link>
            <Link href={routes.signUp} className="inline-flex h-9 items-center rounded-lg border border-border-strong bg-background px-4 text-sm font-medium shadow-xs transition-colors hover:bg-surface">
              Create an account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (data.accounts.length === 0) {
    return (
      <div className="min-h-[calc(100svh-3.25rem)] bg-surface">
        <InboxZeroState
          providers={providers}
          onConnectDev={async () => {
            const result = await connectDevAccountAction();
            toast({
              title: result.ok ? "Development mailbox connected" : "Couldn't connect",
              description: result.message,
              variant: result.ok ? "success" : "danger",
            });
            if (result.ok) router.refresh();
          }}
          onOpenConnect={() => setConnectOpen(true)}
        />
        <ConnectAccountDialog
          open={connectOpen}
          onOpenChange={setConnectOpen}
          providers={providers}
          hasDevAccount={false}
        />
      </div>
    );
  }

  const isListViewRoute = view === "drafts" || view === "scheduled" || view === "follow-ups";
  const worstAccount = data.accounts.reduce<(typeof data.accounts)[number] | null>(
    (worst, current) => {
      if (current.status === "error") return current;
      if (!worst && current.lastSyncAt && nowMs - new Date(current.lastSyncAt).getTime() > STALE_MINUTES * 60_000) return current;
      return worst;
    },
    null,
  );

  return (
    <div className="flex h-[calc(100svh-3.25rem)] bg-surface">
      {/* Area B — inbox navigation */}
      <InboxNav
        view={view}
        counts={data.counts}
        accounts={data.accounts}
        searchState={searchState}
        onSelectView={(next) => setParams({ view: next === "all" ? null : next })}
        onSelectAccount={(accountId) => setParams({ account: searchState.accountId === accountId ? null : accountId })}
        onOpenConnect={() => setConnectOpen(true)}
        className="hidden w-60 shrink-0 md:flex"
      />

      {/* Area C + D */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Toolbar */}
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="hidden truncate text-sm font-semibold text-foreground sm:block">
              {VIEW_LABELS[view]}
            </h1>
            <span className="hidden rounded-full bg-surface-strong px-2 py-0.5 text-2xs font-medium text-muted-foreground sm:inline-block">
              {view === "drafts" || view === "scheduled" || view === "follow-ups"
                ? data.counts[view]
                : data.totalForView}
            </span>
            {/* Mobile view switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="md:hidden">
                  {VIEW_LABELS[view]}
                  <ChevronDown className="size-3.5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {(Object.keys(VIEW_LABELS) as InboxViewId[]).map((id) => (
                  <DropdownMenuItem key={id} onClick={() => setParams({ view: id === "all" ? null : id })}>
                    {VIEW_LABELS[id]}
                    {data.counts[id] > 0 ? (
                      <span className="ml-auto text-2xs text-subtle-foreground">{data.counts[id]}</span>
                    ) : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="relative ml-auto w-full max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle-foreground" aria-hidden="true" />
            <Input
              ref={searchRef}
              type="search"
              aria-label="Search conversations"
              placeholder="Search sender, subject, or message…"
              className="h-8 pl-8 pr-8 text-[13px]"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
            />
            {searchDraft ? (
              <button
                type="button"
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-subtle-foreground transition-colors hover:text-foreground"
                onClick={() => {
                  setSearchDraft("");
                  setParams({ q: null });
                }}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-1">
            <Tooltip content={syncing ? "Syncing…" : "Sync now"}>
              <Button variant="ghost" size="icon-sm" aria-label="Sync now" loading={syncing} onClick={syncNow}>
                {syncing ? null : <RefreshCw aria-hidden="true" />}
              </Button>
            </Tooltip>
            <Tooltip content={selectionMode ? "Exit selection" : "Select conversations"}>
              <Button
                variant={selectionMode ? "primary" : "ghost"}
                size="icon-sm"
                aria-label="Toggle selection mode"
                aria-pressed={selectionMode}
                onClick={() => {
                  setSelectionMode((current) => !current);
                  setSelectedIds(new Set());
                }}
              >
                {selectionMode ? <Square aria-hidden="true" /> : <CheckSquare aria-hidden="true" />}
              </Button>
            </Tooltip>
            <Button size="sm" className="hidden sm:inline-flex" onClick={() => setCompose({ kind: "to", conversationId: null })}>
              <MailPlus aria-hidden="true" />
              Compose
            </Button>
            <Button size="icon-sm" className="sm:hidden" aria-label="Compose" onClick={() => setCompose({ kind: "to", conversationId: null })}>
              <MailPlus aria-hidden="true" />
            </Button>
            <Tooltip content={<span className="flex items-center gap-1.5">Keyboard shortcuts<kbd className="rounded bg-white/15 px-1 font-sans text-2xs">?</kbd></span>}>
              <Button variant="ghost" size="icon-sm" aria-label="Keyboard shortcuts" className="hidden lg:inline-flex" onClick={() => setHelpOpen(true)}>
                <Keyboard aria-hidden="true" />
              </Button>
            </Tooltip>
            <Tooltip content={aiPanelOpen ? "Hide intelligence panel" : "Show intelligence panel"}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Toggle intelligence panel"
                aria-pressed={aiPanelOpen}
                className="hidden lg:inline-flex"
                onClick={() => setAiPanelOpen(!aiPanelOpen)}
              >
                {aiPanelOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRightOpen aria-hidden="true" />}
              </Button>
            </Tooltip>
          </div>
        </div>

        {/* Health / offline banners */}
        {offline ? (
          <div className="flex items-center gap-2 border-b border-warning-200 bg-warning-50 px-4 py-1.5 text-xs text-warning-700">
            <WifiOff className="size-3.5" aria-hidden="true" />
            You&apos;re offline — triage actions will fail until the connection returns.
          </div>
        ) : null}
        {worstAccount ? (
          <div className="flex items-center gap-2 border-b border-warning-200 bg-warning-50 px-4 py-1.5 text-xs text-warning-700">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
            {worstAccount.status === "error"
              ? `${worstAccount.displayName} had a sync problem: ${worstAccount.lastSyncError ?? "unknown error"}. Retrying happens automatically; use Sync now to retry immediately.`
              : `${worstAccount.displayName} last synced ${formatRelativeTime(worstAccount.lastSyncAt ?? new Date().toISOString())} — data may be behind.`}
          </div>
        ) : null}

        {/* Selection bar */}
        {selectionMode && !isListViewRoute ? (
          <div className="flex items-center gap-2 border-b border-border bg-brand-50/60 px-4 py-1.5 text-xs text-foreground">
            <span className="font-medium">{selectedIds.size} selected</span>
            <button type="button" className="text-brand-700 underline underline-offset-2" onClick={() => setSelectedIds(new Set(list.map((item) => item.id)))}>
              Select all
            </button>
            <span className="ml-auto flex items-center gap-1">
              <Button variant="ghost" size="xs" disabled={selectedIds.size === 0} onClick={() => markRead([...selectedIds], true)}>
                Mark read
              </Button>
              <Button variant="ghost" size="xs" disabled={selectedIds.size === 0} onClick={() => archive([...selectedIds], true)}>
                <Archive aria-hidden="true" />
                Archive
              </Button>
            </span>
          </div>
        ) : null}

        {/* Panes */}
        {isListViewRoute ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {view === "follow-ups" ? (
              <FollowUpsView followUps={data.followUps} />
            ) : (
              <DraftsView
                drafts={data.drafts}
                scheduled={view === "scheduled"}
                onCompose={(draft) => setCompose({ kind: draft.composeKind, conversationId: draft.conversationId, draft })}
              />
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* Area C — conversation list (hidden on mobile when a conversation is open) */}
            <div
              className={cn(
                "min-h-0 shrink-0 flex-col border-r border-border bg-background",
                requestedConversationId ? "hidden md:flex" : "flex w-full md:w-auto",
              )}
              style={{ width: undefined }}
            >
              <div className="flex min-h-0 flex-1 md:w-[var(--list-width)] flex-col" style={{ ["--list-width" as string]: `${listWidth}px` }}>
                {view === "priority" ? (
                  <div className="border-b border-border bg-background px-4 py-3">
                    <BriefingCard />
                  </div>
                ) : null}
                <ConversationList
                  items={list}
                  activeId={activeId}
                  selectedId={selected?.id ?? null}
                  selectionMode={selectionMode}
                  selectedIds={selectedIds}
                  view={view}
                  searchContext={searchState.q ? searchState.q : null}
                  hasMore={data.hasMore}
                  page={page}
                  totalForView={data.totalForView}
                  onActivate={setActiveId}
                  onOpen={openConversation}
                  onToggleStar={toggleStar}
                  onToggleSelect={(id) =>
                    setSelectedIds((current) => {
                      const next = new Set(current);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  onLoadMore={() => setParams({ page: String(page + 1) }, { keepPage: true })}
                />
              </div>
            </div>

            {/* Drag handle (desktop) */}
            <div
              className="hidden w-px shrink-0 cursor-col-resize bg-border transition-colors hover:bg-brand-400 md:block"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize conversation list"
              onPointerDown={(event) => {
                resizing.current = { startX: event.clientX, startWidth: listWidth };
              }}
            />

            {/* Area D — reader */}
            <div className={cn("min-w-0 flex-1", requestedConversationId ? "flex" : "hidden md:flex")}>
              <ConversationReader
                key={selected?.id ?? requestedConversationId ?? "empty"}
                conversation={selected}
                requestedId={requestedConversationId}
                onBack={() => setParams({ c: null })}
                onToggleStar={toggleStar}
                onMarkRead={markRead}
                onArchive={archive}
                onCompose={(kind) =>
                  setCompose({ kind, conversationId: selected?.id ?? activeId })
                }
                onAiPanelToggle={() => setAiPanelOpen(!aiPanelOpen)}
                aiPanelOpen={aiPanelOpen}
              />
            </div>
          </div>
        )}
      </div>

      {/* Area E — contextual intelligence panel (desktop inline) */}
      {!isListViewRoute && aiPanelOpen ? (
        <IntelligencePanel
          conversation={selected}
          className="hidden w-[22rem] shrink-0 border-l border-border bg-background xl:flex xl:flex-col"
        />
      ) : null}

      {/* Area E on tablet/laptop — drawer */}
      <IntelligenceDrawer conversation={selected} />

      {/* Dialogs */}
      <ComposeDialog
        state={compose}
        onOpenChange={(open) => (open ? null : setCompose(null))}
        accounts={data.accounts}
        conversation={selected}
        onSent={(conversationId) => {
          setCompose(null);
          if (conversationId) openConversation(conversationId);
        }}
      />
      <ConnectAccountDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        providers={providers}
        accounts={data.accounts}
        hasDevAccount={data.accounts.some((item) => item.provider === "dev")}
      />
      {helpOpen ? <ShortcutsDialog onOpenChange={setHelpOpen} /> : null}
    </div>
  );
}

/* ─── First-run empty state ────────────────────────────────────────────────── */

function InboxZeroState({
  providers,
  onConnectDev,
  onOpenConnect,
}: {
  providers: ProviderRegistration[];
  onConnectDev: () => Promise<void>;
  onOpenConnect: () => void;
}) {
  const [connecting, setConnecting] = React.useState(false);
  const devProvider = providers.find((provider) => provider.id === "dev");

  return (
    <div className="mx-auto max-w-3xl px-6 py-16">
      <div className="text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-xl border border-brand-100 bg-brand-50 text-brand-600">
          <Inbox className="size-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-display-sm font-semibold tracking-tight text-foreground">
          Your inbox is ready and waiting
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
          Connect an email account and threads flow in — with AI summaries, reply drafting,
          and follow-up tracking from the first message.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Button
            loading={connecting}
            onClick={async () => {
              setConnecting(true);
              await onConnectDev();
              setConnecting(false);
            }}
          >
            {devProvider ? <FlaskConical className="size-4" aria-hidden="true" /> : null}
            Connect the development mailbox
          </Button>
          <Button variant="outline" onClick={onOpenConnect}>
            View all providers
          </Button>
        </div>
      </div>

      <div className="mt-10 grid gap-4 sm:grid-cols-3">
        {[
          {
            title: "Real sync pipeline",
            body: "The development mailbox runs the identical engine Gmail and Outlook use — threading, drafts, sending, deduplication.",
          },
          {
            title: "AI that stays grounded",
            body: "Summaries and reply drafts cite only what your messages actually say. Nothing invented.",
          },
          {
            title: "Follow-ups that close",
            body: "Commitments you make become trackable items — confirm, snooze, complete, and they surface on Home.",
          },
        ].map((card) => (
          <div key={card.title} className="rounded-xl border border-border bg-background p-4">
            <p className="text-sm font-medium text-foreground">{card.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{card.body}</p>
          </div>
        ))}
      </div>

      <p className="mt-8 text-center text-xs text-subtle-foreground">
        Gmail and Outlook need provider credentials and approval that this environment doesn&apos;t
        have — the connect dialog says exactly what each one requires.
      </p>
    </div>
  );
}

/* ─── Tablet AI drawer ────────────────────────────────────────────────────── */

function IntelligenceDrawer({ conversation }: { conversation: ConversationDetail | null }) {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const media = window.matchMedia("(min-width: 768px) and (max-width: 1279px)");
    if (!media.matches) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "i" && !event.metaKey && !event.ctrlKey) {
        const target = event.target as HTMLElement | null;
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!conversation) return null;
  return (
    <Drawerish open={open} onOpenChange={setOpen}>
      <IntelligencePanel conversation={conversation} className="w-[22rem] border-l border-border bg-background" />
    </Drawerish>
  );
}

function Drawerish({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) {
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        className="fixed bottom-6 right-6 z-30 hidden items-center gap-2 rounded-full bg-inverse px-4 py-2.5 text-sm font-medium text-inverse-foreground shadow-lg transition-transform hover:scale-105 md:flex xl:hidden"
      >
        Intelligence
        <kbd className="rounded bg-white/15 px-1 font-sans text-2xs">i</kbd>
      </button>
    );
  }
  return (
    <div className="fixed inset-0 z-40 hidden md:flex xl:hidden" role="dialog" aria-label="Conversation intelligence">
      <button type="button" className="absolute inset-0 bg-inverse/30 backdrop-blur-[1px]" aria-label="Close panel" onClick={() => onOpenChange(false)} />
      <div className="relative ml-auto h-full animate-slide-in-right">{children}</div>
    </div>
  );
}

/* ─── Shortcuts help ───────────────────────────────────────────────────────── */

function ShortcutsDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const rows: [string, string][] = [
    ["j / k", "Move down / up the list"],
    ["Enter or o", "Open the highlighted conversation"],
    ["e", "Archive / restore the highlighted conversation"],
    ["s", "Star or unstar"],
    ["u", "Toggle read / unread"],
    ["r", "Reply to the open conversation"],
    ["f", "Forward the open conversation"],
    ["c", "Compose a new message"],
    ["/", "Focus search"],
    ["i", "Toggle the intelligence panel (tablet)"],
    ["Esc", "Leave selection mode or close"],
    ["⌘/Ctrl + Enter", "Send in the composer"],
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
      <button type="button" className="absolute inset-0 bg-inverse/40 backdrop-blur-[2px]" aria-label="Close" onClick={() => onOpenChange(false)} />
      <div className="relative w-full max-w-sm animate-zoom-in rounded-2xl border border-border bg-background p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Keyboard shortcuts</h2>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => onOpenChange(false)}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <dl className="mt-4 space-y-1.5">
          {rows.map(([keys, description]) => (
            <div key={keys} className="flex items-center justify-between gap-4">
              <dt className="text-xs text-muted-foreground">{description}</dt>
              <dd className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-sans text-2xs font-medium text-foreground">{keys}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
