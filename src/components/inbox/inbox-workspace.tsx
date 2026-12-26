"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  CheckSquare,
  CircleAlert,
  Keyboard,
  Mail,
  MailOpen,
  Menu,
  MoreHorizontal,
  RefreshCw,
  Settings2,
  SquarePen,
  Star,
  Sunrise,
  WifiOff,
  X,
} from "lucide-react";
import {
  archiveAction,
  deleteConversationAction,
  labelAction,
  markReadAction,
  priorityOverrideAction,
  searchMailboxAction,
  snoozeAction,
  starAction,
  syncNowAction,
  type ActionResult,
} from "@/app/(app)/inbox/actions";
import { BriefingDrawer } from "@/components/inbox/briefing-card";
import { Composer, type ComposeRequest } from "@/components/inbox/compose-dialog";
import { ConnectAccountDialog, ProviderList, useOAuthConnect } from "@/components/inbox/connect-account-dialog";
import { ConversationList, type RowActions } from "@/components/inbox/conversation-list";
import { ConversationReader, type ReaderActions } from "@/components/inbox/conversation-reader";
import { DraftsView } from "@/components/inbox/drafts-view";
import { FollowUpsView } from "@/components/inbox/follow-ups-view";
import { InboxNav } from "@/components/inbox/inbox-nav";
import { IntelligencePanel } from "@/components/inbox/intelligence-panel";
import { NO_FILTERS, SearchBar, type InboxSearchState, type ParamPatch } from "@/components/inbox/search-bar";
import { RelativeTime, shortDateTime, useMediaQuery } from "@/components/inbox/shared";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerCloseButton, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { VIEW_LABELS, type AccountView, type ConversationDetail, type ConversationListItem, type DraftView, type InboxViewId } from "@/lib/inbox/model";
import type { ProviderRegistration } from "@/lib/inbox/providers/registry";
import { routes } from "@/lib/routes";
import type { InboxData } from "@/lib/server/inbox/queries";
import { useLocalState } from "@/lib/use-local-state";
import { cn } from "@/lib/utils";

/**
 * Inbox layout and state. The address bar holds the view, search and open
 * conversation, so Back, reload and shared bookmarks behave as expected.
 *
 *   phone          list, then the conversation on its own
 *   tablet         list + conversation; views and insights in drawers
 *   desktop        views + list + conversation; insights beside it when there is room
 */

const HEARTBEAT_MS = 60_000;
const LIST_MIN = 300;
const LIST_MAX = 520;

type ListPatch = { ids: string[]; change: Partial<ConversationListItem> | "remove" };

export function InboxWorkspace({
  data,
  view,
  searchState,
  selected,
  requestedConversationId,
  openDraft,
  providers,
  aiEnabled,
  backgroundSending,
}: {
  data: InboxData | null;
  view: InboxViewId;
  searchState: InboxSearchState;
  selected: ConversationDetail | null;
  requestedConversationId: string | null;
  openDraft: DraftView | null;
  providers: ProviderRegistration[];
  aiEnabled: boolean;
  backgroundSending: boolean;
}) {
  if (!data) {
    return (
      <Centered title="Sign in to open your inbox">
        <Link href={routes.signIn} className={buttonVariants({ variant: "primary" })}>
          Sign in
        </Link>
      </Centered>
    );
  }
  if (data.accounts.length === 0) {
    return (
      <Centered title="Connect your mail" description="You sign in on the provider's own page, and MeetingOS never sees your password. Your mail stays visible only to you.">
        <ConnectResult />
        <div className="w-full text-left">
          <ProviderList providers={providers} hasSample={false} />
        </div>
      </Centered>
    );
  }
  return (
    <Workspace
      data={data}
      view={view}
      searchState={searchState}
      selected={selected}
      requestedConversationId={requestedConversationId}
      openDraft={openDraft}
      providers={providers}
      aiEnabled={aiEnabled}
      backgroundSending={backgroundSending}
    />
  );
}

function Centered({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[calc(100svh-var(--chrome-h)-3.5rem)] max-w-lg flex-col items-center justify-center px-6 py-10 text-center">
      <h1 className="text-title-2 font-semibold tracking-tight text-foreground">{title}</h1>
      {description ? <p className="mt-2 text-body text-muted-foreground">{description}</p> : null}
      <div className="mt-6 flex w-full flex-col items-center">{children}</div>
    </div>
  );
}

const CONNECT_RESULTS: Record<string, { title: string; description?: string }> = {
  connected: { title: "Mailbox connected", description: "Your recent mail is being imported." },
  denied: { title: "Mailbox not connected", description: "Access wasn't allowed on the provider's page." },
  expired: { title: "Mailbox not connected", description: "The sign-in took too long. Start again." },
  permissions: { title: "Mailbox not connected", description: "All requested permissions are needed for reading and sending. Try again and leave them selected." },
  "wrong-account": { title: "Mailbox not reconnected", description: "You signed in with a different address than the one being reconnected." },
  failed: { title: "Mailbox not connected", description: "The provider didn't complete the sign-in. Try again." },
};

/** Reports how the visit to the provider's consent page ended. */
function ConnectResult() {
  const { toast } = useToast();
  const result = useSearchParams().get("connect");
  React.useEffect(() => {
    const message = result ? CONNECT_RESULTS[result] : undefined;
    if (!message) return;
    toast({ ...message, variant: result === "connected" ? "success" : "danger", duration: 8000 });
    dropParams("connect", "provider");
  }, [result, toast]);
  return null;
}

/** Removes one-time parameters without reloading the page. */
function dropParams(...names: string[]) {
  const params = new URLSearchParams(window.location.search);
  names.forEach((name) => params.delete(name));
  window.history.replaceState(null, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`);
}

function useOnline(): boolean {
  return React.useSyncExternalStore(
    (notify) => {
      window.addEventListener("online", notify);
      window.addEventListener("offline", notify);
      return () => {
        window.removeEventListener("online", notify);
        window.removeEventListener("offline", notify);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

/** Keeps mail current while the Inbox is visible, without holding up rendering. */
function useHeartbeat() {
  const router = useRouter();
  React.useEffect(() => {
    let timer = 0;
    let hiddenAt = 0;
    let stopped = false;
    let running = false;
    async function beat() {
      window.clearTimeout(timer);
      if (running || document.hidden || !navigator.onLine) return;
      running = true;
      const response = await fetch("/api/inbox/refresh", { method: "POST" }).catch(() => null);
      const body = (response?.ok ? await response.json().catch(() => null) : null) as { changed?: boolean; pending?: boolean } | null;
      running = false;
      if (stopped) return;
      if (body?.changed) router.refresh();
      timer = window.setTimeout(beat, body?.pending ? 5_000 : HEARTBEAT_MS);
    }
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
      } else {
        // Push notifications may have updated the mailbox in the meantime.
        if (Date.now() - hiddenAt > 2 * HEARTBEAT_MS) router.refresh();
        void beat();
      }
    };
    void beat();
    window.addEventListener("online", beat);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("online", beat);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router]);
}

/** Views a conversation leaves when it is archived, restored, or snoozed. */
const leavesOnArchive = (view: InboxViewId) => !["starred", "sent", "archived"].includes(view);

function Workspace({
  data,
  view,
  searchState,
  selected: selectedFromServer,
  requestedConversationId,
  openDraft,
  providers,
  aiEnabled,
  backgroundSending,
}: Omit<React.ComponentProps<typeof InboxWorkspace>, "data"> & { data: InboxData }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const online = useOnline();
  const roomForPanel = useMediaQuery("(min-width: 1440px)");
  useHeartbeat();

  const [selectedIds, setSelectedIds] = React.useState<ReadonlySet<string>>(new Set());
  const [selectMode, setSelectMode] = React.useState(false);
  const [compose, setCompose] = React.useState<ComposeRequest | null>(null);
  const [overlay, setOverlay] = React.useState<"accounts" | "help" | "nav" | "briefing" | "delete" | null>(null);
  const [panelPinned, setPanelPinned] = useLocalState("meetingos:inbox-ai-panel", true);
  const [panelDrawer, setPanelDrawer] = React.useState(false);
  const [listWidth, setListWidth] = useLocalState("meetingos:inbox-list-width", 348);
  const [navigating, startNavigation] = React.useTransition();
  const [target, setTarget] = React.useState<{ kind: "open" | "more"; id?: string } | null>(null);
  const [working, startWork] = React.useTransition();
  const [syncing, setSyncing] = React.useState(false);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const focusedRow = React.useRef<string | null>(null);
  const lastToggled = React.useRef<string | null>(null);
  const composeKey = React.useRef(0);

  // Changes show at once and fall back to the server's answer when the action ends.
  const [list, patchList] = React.useOptimistic(data.list, (current: ConversationListItem[], { ids, change }: ListPatch) =>
    change === "remove"
      ? current.filter((item) => !ids.includes(item.id))
      : current.map((item) => (ids.includes(item.id) ? { ...item, ...change } : item)),
  );
  const [selected, patchSelected] = React.useOptimistic(
    selectedFromServer,
    (current: ConversationDetail | null, change: Partial<ConversationDetail>) => (current ? { ...current, ...change } : current),
  );

  const chosen = list.filter((item) => selectedIds.has(item.id));
  const selecting = selectMode || chosen.length > 0;
  const opening = navigating && target?.kind === "open" && target.id !== selected?.id;
  const readerShown = requestedConversationId !== null || opening;
  const fullPage = view === "drafts" || view === "scheduled" || view === "follow-ups";
  const panelInline = roomForPanel && panelPinned && selected !== null && !opening;
  const filtered = Boolean(
    searchState.q || searchState.hasAttachment || searchState.unreadOnly || searchState.starredOnly || searchState.from || searchState.to || searchState.person || searchState.accountId || searchState.label,
  );

  /* ─── Navigation ─────────────────────────────────────────────────────── */

  const hrefWith = (patch: ParamPatch) => {
    const next = new URLSearchParams(searchParams);
    // Deep-link names are replaced by the normal ones on the first navigation.
    ["conversation", "draft", "followUp", "connect", "provider"].forEach((name) => next.delete(name));
    if (!("page" in patch) && !("c" in patch)) next.delete("page");
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return `${pathname}${next.size ? `?${next}` : ""}`;
  };

  const go = (patch: ParamPatch, options: { replace?: boolean; target?: typeof target } = {}) => {
    setTarget(options.target ?? null);
    startNavigation(() => router[options.replace ? "replace" : "push"](hrefWith(patch), { scroll: false }));
  };

  const openConversation = (id: string) => {
    setOverlay(null);
    go(fullPage ? { c: id, view: null } : { c: id }, { target: { kind: "open", id } });
  };
  const closeConversation = () => go({ c: null });
  const selectView = (next: InboxViewId) => {
    setOverlay(null);
    clearSelection();
    go({ view: next === "all" ? null : next, c: null, ...NO_FILTERS, account: searchState.accountId });
  };
  const clearSelection = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  // Opening a conversation marks it read, once per visit.
  const markedRead = React.useRef<string | null>(null);
  const unreadOpenId = selectedFromServer && !selectedFromServer.isRead ? selectedFromServer.id : null;
  React.useEffect(() => {
    if (!unreadOpenId || markedRead.current === unreadOpenId) return;
    markedRead.current = unreadOpenId;
    startWork(async () => {
      patchList({ ids: [unreadOpenId], change: { isRead: true } });
      await markReadAction([unreadOpenId], true).catch(() => undefined); // still shown as unread
    });
  }, [unreadOpenId, patchList]);
  React.useEffect(() => {
    if (!requestedConversationId) markedRead.current = null;
  }, [requestedConversationId]);

  /* ─── Triage ─────────────────────────────────────────────────────────── */

  const act = (
    ids: string[],
    change: ListPatch["change"],
    action: () => Promise<ActionResult<unknown>>,
    done?: { title: string; undo?: () => Promise<ActionResult<unknown>> },
  ) =>
    startWork(async () => {
      patchList({ ids, change });
      if (change !== "remove" && selected && ids.includes(selected.id)) patchSelected(change as Partial<ConversationDetail>);
      const result = await action().catch((): ActionResult => ({ ok: false, message: "You appear to be offline." }));
      if (!result.ok) {
        toast({ title: "That didn't work", description: result.message, variant: "danger" });
      } else if (done) {
        const undo = done.undo;
        toast({
          title: done.title,
          variant: "success",
          action: undo
            ? {
                label: "Undo",
                onClick: () =>
                  startWork(async () => {
                    const undone = await undo().catch((): ActionResult => ({ ok: false, message: "You appear to be offline." }));
                    if (!undone.ok) toast({ title: "Couldn't undo", description: undone.message, variant: "danger" });
                  }),
              }
            : undefined,
        });
      }
    });

  const plural = (count: number, text: string) => (count === 1 ? `Conversation ${text}` : `${count} conversations ${text}`);

  const star = (ids: string[], isStarred: boolean) => act(ids, { isStarred }, () => starAction(ids, isStarred));

  const read = (ids: string[], isRead: boolean) => {
    if (!isRead && selected && ids.includes(selected.id)) closeConversation();
    act(ids, { isRead }, () => markReadAction(ids, isRead));
  };

  const archive = (ids: string[], archived: boolean) => {
    const leaves = archived ? leavesOnArchive(view) : view === "archived";
    if (leaves && selected && ids.includes(selected.id)) closeConversation();
    act(ids, leaves && !(view === "all" && searchState.q) ? "remove" : { isArchived: archived }, () => archiveAction(ids, archived), {
      title: plural(ids.length, archived ? "archived" : "moved to the inbox"),
      undo: () => archiveAction(ids, !archived),
    });
  };

  const snooze = (conversation: ConversationDetail, untilIso: string | null) => {
    closeConversation();
    act([conversation.id], untilIso === null ? { snoozedUntil: null } : view === "snoozed" ? { snoozedUntil: untilIso } : "remove", () => snoozeAction(conversation.id, untilIso), {
      title: untilIso ? `Snoozed until ${shortDateTime(new Date(untilIso))}` : "Back in the inbox",
      undo: () => snoozeAction(conversation.id, conversation.snoozedUntil),
    });
  };

  const remove = (id: string) => {
    setOverlay(null);
    closeConversation();
    act([id], "remove", () => deleteConversationAction(id), { title: "Moved to trash" });
  };

  const toggleSelect = (id: string, range: boolean) => {
    const next = new Set(selectedIds);
    const from = range && lastToggled.current ? list.findIndex((item) => item.id === lastToggled.current) : -1;
    const to = list.findIndex((item) => item.id === id);
    if (from >= 0) list.slice(Math.min(from, to), Math.max(from, to) + 1).forEach((item) => next.add(item.id));
    else if (!next.delete(id)) next.add(id);
    lastToggled.current = id;
    setSelectedIds(next);
    if (next.size === 0) setSelectMode(false);
  };

  async function syncNow() {
    setSyncing(true);
    const results = await Promise.all(
      data.accounts
        .filter((account) => account.status !== "needs-reconnect")
        .map((account) => syncNowAction(account.id).catch((): ActionResult<{ changed: number }> => ({ ok: false, message: "You appear to be offline." }))),
    );
    setSyncing(false);
    const failed = results.find((result) => !result.ok);
    const changed = results.reduce((sum, result) => sum + (result.data?.changed ?? 0), 0);
    toast(
      failed
        ? { title: "Couldn't check for mail", description: failed.message, variant: "danger" }
        : { title: changed ? "Inbox updated" : "No new mail", variant: "success" },
    );
  }

  /* ─── Compose ────────────────────────────────────────────────────────── */

  const startCompose = (request: Omit<ComposeRequest, "key">) => {
    if (compose) {
      toast({ title: "A message is already open", description: "Send it or close it first. Closing keeps it in Drafts.", variant: "info" });
      return;
    }
    composeKey.current += 1;
    setCompose({ ...request, key: composeKey.current });
  };
  const newMessage = () => startCompose({ kind: "to", conversation: null, accountId: searchState.accountId });

  async function searchMailbox() {
    const result = await searchMailboxAction(searchState.q, searchState.accountId).catch((): ActionResult<{ added: number }> => ({ ok: false, message: "You appear to be offline." }));
    const added = result.data?.added ?? 0;
    toast(
      result.ok
        ? { title: added ? `${added} more conversation${added === 1 ? "" : "s"} found` : "Nothing else in your mailbox", variant: added ? "success" : "info" }
        : { title: "Couldn't search your mailbox", description: result.message, variant: "danger" },
    );
  }

  // Links from other modules: a prefilled message or a saved draft.
  const composeParam = searchParams.get("compose") === "1";
  const linkedDraftId = openDraft?.id ?? null;
  const consumed = React.useRef<string | null>(null);
  React.useEffect(() => {
    const link = composeParam ? "compose" : linkedDraftId;
    if (!link || consumed.current === link) return;
    consumed.current = link;
    if (composeParam) {
      const link = new URLSearchParams(window.location.search);
      const recipient = link.get("to");
      startCompose({ kind: "to", conversation: null, to: recipient ? [recipient] : [], subject: link.get("subject")?.slice(0, 200) });
      dropParams("compose", "to", "subject");
    } else if (openDraft) {
      startCompose({ kind: openDraft.composeKind, conversation: null, draft: openDraft });
      dropParams("draft");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per link
  }, [composeParam, linkedDraftId]);

  /* ─── Keyboard ───────────────────────────────────────────────────────── */

  const onKey = (event: KeyboardEvent) => {
    const element = event.target instanceof HTMLElement ? event.target : null;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (element?.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu], [role=listbox]")) return;

    const rows = [...document.querySelectorAll<HTMLAnchorElement>("a[data-conversation]")];
    const inList = element?.closest<HTMLElement>("a[data-conversation]")?.dataset.conversation ?? null;
    const currentId = inList ?? selected?.id ?? focusedRow.current;
    const move = (step: number) => {
      const index = rows.findIndex((row) => row.dataset.conversation === currentId);
      const next = rows[index < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, index + step))];
      next?.focus();
      next?.scrollIntoView({ block: "nearest" });
    };
    const item = fullPage ? undefined : list.find((entry) => entry.id === currentId);
    const conversation = selected && !fullPage && (!inList || inList === selected.id) ? selected : null;
    const subject = conversation ?? item;

    const handlers: Record<string, (() => void) | undefined> = {
      j: () => move(1),
      k: () => move(-1),
      ArrowDown: inList ? () => move(1) : undefined,
      ArrowUp: inList ? () => move(-1) : undefined,
      c: newMessage,
      "/": () => searchRef.current?.focus(),
      "?": () => setOverlay("help"),
      e: subject && (() => (chosen.length ? archive(chosen.map((entry) => entry.id), view !== "archived") : archive([subject.id], !subject.isArchived))),
      s: subject && (() => star([subject.id], !subject.isStarred)),
      u: subject && (() => read([subject.id], conversation ? false : !subject.isRead)),
      x: item && (() => toggleSelect(item.id, false)),
      r: conversation ? () => startCompose({ kind: "reply", conversation }) : undefined,
      a: conversation ? () => startCompose({ kind: "reply-all", conversation }) : undefined,
      f: conversation ? () => startCompose({ kind: "forward", conversation }) : undefined,
      i: conversation ? togglePanel : undefined,
      Escape: selecting ? clearSelection : requestedConversationId ? closeConversation : undefined,
    };
    const handler = handlers[event.key];
    if (!handler) return;
    event.preventDefault();
    handler();
  };
  const keyHandler = React.useRef(onKey);
  React.useEffect(() => {
    keyHandler.current = onKey;
  });
  React.useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  function togglePanel() {
    if (roomForPanel) setPanelPinned(!panelPinned);
    else setPanelDrawer(!panelDrawer);
  }

  const showMessage = (messageId: string) => {
    setPanelDrawer(false);
    window.dispatchEvent(new CustomEvent("inbox:reveal-message", { detail: messageId }));
    // After a drawer closes, focus returns to its button first.
    window.setTimeout(() => {
      const element = document.getElementById(`message-${messageId}`);
      element?.scrollIntoView({ block: "start", behavior: "smooth" });
      element?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    }, 60);
  };

  /* ─── Render ─────────────────────────────────────────────────────────── */

  const rowActions: RowActions = {
    onOpen: openConversation,
    onStar: (item) => star([item.id], !item.isStarred),
    onRead: (item) => read([item.id], !item.isRead),
    onArchive: (item) => archive([item.id], !item.isArchived),
    onToggleSelect: toggleSelect,
  };
  const readerActions: ReaderActions = {
    onBack: closeConversation,
    onStar: () => selected && star([selected.id], !selected.isStarred),
    onUnread: () => selected && read([selected.id], false),
    onArchive: () => selected && archive([selected.id], !selected.isArchived),
    onSnooze: (untilIso) => selected && snooze(selected, untilIso),
    onPriority: (priorityOverride) =>
      selected &&
      act([selected.id], { priorityOverride }, () => priorityOverrideAction(selected.id, priorityOverride), {
        title: priorityOverride === "boost" ? "Always in Priority" : priorityOverride === "mute" ? "Kept out of Priority" : "Priority is automatic again",
      }),
    onLabel: (labelId, on) => {
      if (!selected) return;
      const labels = on ? [...selected.labels, labelId] : selected.labels.filter((item) => item !== labelId);
      startWork(async () => {
        patchSelected({ labels });
        const result = await labelAction(selected.id, labelId, on).catch((): ActionResult => ({ ok: false, message: "You appear to be offline." }));
        if (!result.ok) toast({ title: "That didn't work", description: result.message, variant: "danger" });
      });
    },
    onDelete: () => setOverlay("delete"),
    onCompose: (kind, messageId) => selected && startCompose({ kind, conversation: selected, messageId }),
    onTogglePanel: togglePanel,
  };

  const nav = (
    <InboxNav
      view={view}
      counts={data.counts}
      accounts={data.accounts}
      accountId={searchState.accountId}
      onSelectView={selectView}
      onSelectAccount={(accountId) => {
        setOverlay(null);
        go({ account: accountId, label: null, c: null });
      }}
      label={searchState.label}
      onSelectLabel={(accountId, label) => {
        setOverlay(null);
        clearSelection();
        go({ view: null, ...NO_FILTERS, account: label ? accountId : searchState.accountId, label, c: null });
      }}
      onManageAccounts={() => setOverlay("accounts")}
      className="min-h-0 flex-1"
    />
  );
  const panel = selected ? (
    <IntelligencePanel key={selected.id} conversation={selected} onOpenConversation={openConversation} onShowMessage={showMessage} className="flex-1" />
  ) : null;

  const header = selecting ? (
    <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-border bg-brand-50 px-2" role="toolbar" aria-label="Selected conversations">
      <Button variant="ghost" size="icon-sm" className="max-md:size-10" aria-label="Cancel selection" onClick={clearSelection}>
        <X aria-hidden="true" />
      </Button>
      <span className="px-1 text-[13px] font-medium text-foreground" role="status">
        {chosen.length} selected
      </span>
      <span className="flex-1" />
      {chosen.length < list.length ? (
        <Button variant="ghost" size="xs" onClick={() => setSelectedIds(new Set(list.map((item) => item.id)))}>
          All
        </Button>
      ) : null}
      <BulkButton label={chosen.every((item) => item.isStarred) ? "Remove star" : "Star"} disabled={!chosen.length} onClick={() => star(chosen.map((item) => item.id), !chosen.every((item) => item.isStarred))}>
        <Star aria-hidden="true" />
      </BulkButton>
      <BulkButton label={chosen.some((item) => !item.isRead) ? "Mark as read" : "Mark as unread"} disabled={!chosen.length} onClick={() => read(chosen.map((item) => item.id), chosen.some((item) => !item.isRead))}>
        {chosen.some((item) => !item.isRead) ? <MailOpen aria-hidden="true" /> : <Mail aria-hidden="true" />}
      </BulkButton>
      <BulkButton
        label={view === "archived" ? "Move to inbox" : "Archive"}
        disabled={!chosen.length}
        onClick={() => {
          archive(chosen.map((item) => item.id), view !== "archived");
          clearSelection();
        }}
      >
        {view === "archived" ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
      </BulkButton>
    </div>
  ) : (
    <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-border pl-2 pr-2 xl:pl-4">
      <Button variant="ghost" size="icon-sm" className="max-md:size-10 xl:hidden" aria-label="Views and accounts" onClick={() => setOverlay("nav")}>
        <Menu aria-hidden="true" />
      </Button>
      <h1 className="min-w-0 truncate px-1 text-subtitle font-semibold tracking-tight text-foreground xl:px-0">{VIEW_LABELS[view]}</h1>
      <span className="flex-1" />
      <SyncStatus accounts={data.accounts} syncing={syncing} onSync={() => void syncNow()} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="max-md:size-10" aria-label="Inbox options">
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => setOverlay("briefing")}>
            <Sunrise aria-hidden="true" />
            Briefing
          </DropdownMenuItem>
          {fullPage ? null : (
            <DropdownMenuItem onSelect={() => setSelectMode(true)}>
              <CheckSquare aria-hidden="true" />
              Select conversations
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void syncNow()}>
            <RefreshCw aria-hidden="true" />
            Check for new mail
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setOverlay("accounts")}>
            <Settings2 aria-hidden="true" />
            Mail accounts
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOverlay("help")} shortcut="?">
            <Keyboard aria-hidden="true" />
            Keyboard shortcuts
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="icon-sm" className="ml-1 max-md:size-10 xl:hidden" aria-label="New message" onClick={newMessage}>
        <SquarePen aria-hidden="true" />
      </Button>
    </div>
  );

  return (
    <div className="flex h-[calc(100svh-var(--chrome-h)-3.5rem-env(safe-area-inset-bottom))] min-h-0 flex-col overflow-hidden md:h-[calc(100svh-var(--chrome-h))]">
      <ConnectResult />
      <Banners accounts={data.accounts} online={online} />
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-border xl:flex">
          <div className="px-3 pt-3">
            <Button className="w-full" onClick={newMessage}>
              <SquarePen aria-hidden="true" />
              New message
            </Button>
          </div>
          {nav}
        </aside>

        {fullPage ? (
          <section aria-label={VIEW_LABELS[view]} className="flex min-w-0 flex-1 flex-col">
            {header}
            <div className={cn("min-h-0 flex-1 overflow-y-auto transition-opacity", navigating && "opacity-60")}>
              {view === "follow-ups" ? (
                <FollowUpsView followUps={data.followUps} onOpenConversation={openConversation} />
              ) : (
                <DraftsView
                  drafts={data.drafts}
                  scheduled={view === "scheduled"}
                  onOpen={(draft) => startCompose({ kind: draft.composeKind, conversation: null, draft })}
                />
              )}
            </div>
          </section>
        ) : (
          <>
            <section
              aria-label="Conversations"
              aria-busy={navigating || working}
              style={{ ["--list-w" as string]: `${listWidth}px` }}
              className={cn(
                "relative flex w-full shrink-0 flex-col border-border md:w-80 md:border-r xl:w-[var(--list-w)]",
                readerShown && "max-md:hidden",
              )}
            >
              {header}
              <SearchBar state={searchState} inputRef={searchRef} onChange={(patch) => go(patch, { replace: true })} />
              <div className={cn("flex min-h-0 flex-1 flex-col transition-opacity", navigating && target === null && "opacity-60")}>
                <ConversationList
                  items={list}
                  openId={opening ? (target?.id ?? null) : requestedConversationId}
                  selectedIds={selectedIds}
                  selecting={selecting}
                  view={view}
                  searchTerms={data.searchTerms}
                  filtered={filtered}
                  accountName={data.accounts.length > 1 && !searchState.accountId ? (id) => data.accounts.find((account) => account.id === id)?.emailAddress ?? "" : null}
                  hrefFor={(id) => hrefWith({ c: id })}
                  total={data.totalForView}
                  hasMore={data.hasMore}
                  loadingMore={navigating && target?.kind === "more"}
                  onLoadMore={() => go({ page: String(data.page + 1) }, { replace: true, target: { kind: "more" } })}
                  onClearFilters={() => go(NO_FILTERS)}
                  onSearchMailbox={searchState.q && data.accounts.some((account) => !account.isDevelopment) ? searchMailbox : null}
                  onFocusRow={(id) => {
                    focusedRow.current = id;
                  }}
                  actions={rowActions}
                />
              </div>
              <ResizeHandle width={listWidth} onResize={setListWidth} />
            </section>

            <div className={cn("flex min-w-0 flex-1", !readerShown && "max-md:hidden")}>
              {opening ? (
                <ReaderSkeleton onBack={closeConversation} />
              ) : (
                <ConversationReader
                  key={selected?.id ?? "none"}
                  conversation={selected}
                  labels={data.accounts.find((account) => account.id === selected?.accountId)?.labels ?? []}
                  missing={requestedConversationId !== null && selected === null}
                  panelOpen={roomForPanel ? panelPinned : panelDrawer}
                  actions={readerActions}
                />
              )}
              {panelInline ? (
                <aside aria-label="Insights" className="flex w-80 shrink-0 flex-col border-l border-border">
                  {panel}
                </aside>
              ) : null}
            </div>
          </>
        )}
      </div>

      <Drawer open={overlay === "nav"} onOpenChange={() => setOverlay(null)} side="left" className="max-w-72">
        <DrawerHeader className="items-center px-5 py-3">
          <DrawerTitle>Inbox</DrawerTitle>
          <DrawerCloseButton className="max-md:p-3" />
        </DrawerHeader>
        {nav}
      </Drawer>
      <Drawer open={panelDrawer && !roomForPanel && selected !== null} onOpenChange={setPanelDrawer}>
        <DrawerHeader className="items-center px-4 py-3">
          <DrawerTitle>Insights</DrawerTitle>
          <DrawerCloseButton className="max-md:p-3" />
        </DrawerHeader>
        {panel}
      </Drawer>
      {overlay === "briefing" ? (
        <BriefingDrawer onClose={() => setOverlay(null)} onOpenConversation={openConversation} onOpenFollowUps={() => selectView("follow-ups")} />
      ) : null}
      {overlay === "accounts" ? <ConnectAccountDialog onClose={() => setOverlay(null)} accounts={data.accounts} providers={providers} /> : null}
      {overlay === "help" ? <ShortcutsDialog onClose={() => setOverlay(null)} /> : null}
      <ConfirmDialog
        open={overlay === "delete"}
        onOpenChange={() => setOverlay(null)}
        tone="danger"
        title="Delete this conversation?"
        description={
          selected?.isDevelopment
            ? "It is removed from the sample mailbox."
            : "It moves to the trash in your mailbox, where your provider deletes it after a while."
        }
        confirmLabel="Delete"
        onConfirm={() => selected && remove(selected.id)}
      />
      {compose ? (
        <Composer
          key={compose.key}
          request={compose}
          accounts={data.accounts}
          aiEnabled={aiEnabled}
          backgroundSending={backgroundSending}
          onClose={(result) => {
            setCompose(null);
            if (result === "kept") toast({ title: "Saved in Drafts" });
            if (result === "discarded") toast({ title: "Draft discarded" });
            if (result !== "untouched") router.refresh();
          }}
          onSent={() => {
            setCompose(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function BulkButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button variant="ghost" size="icon-sm" className="max-md:size-10" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  );
}

/** One quiet line about freshness; it doubles as the "check now" button. */
function SyncStatus({ accounts, syncing, onSync }: { accounts: AccountView[]; syncing: boolean; onSync: () => void }) {
  const oldest = accounts
    .map((account) => account.lastSyncAt)
    .filter((value): value is string => value !== null)
    .sort()[0];
  return (
    <button
      type="button"
      onClick={onSync}
      disabled={syncing}
      title="Check for new mail"
      className="rounded px-1.5 py-1 text-caption text-subtle-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 max-sm:hidden"
    >
      {syncing ? "Checking…" : oldest ? <>Updated <RelativeTime iso={oldest} /></> : "Check for mail"}
    </button>
  );
}

function Banners({ accounts, online }: { accounts: AccountView[]; online: boolean }) {
  const { connect, connecting } = useOAuthConnect();
  const reconnect = accounts.find((account) => account.status === "needs-reconnect" && !account.isDevelopment);
  const failing = accounts.find((account) => account.status === "error");
  const importing = accounts.find((account) => account.isImporting);
  if (!online) {
    return (
      <Banner tone="warning" icon={<WifiOff aria-hidden="true" />}>
        You&apos;re offline. You can read what&apos;s on screen; changes need a connection.
      </Banner>
    );
  }
  if (reconnect) {
    return (
      <Banner tone="danger" icon={<CircleAlert aria-hidden="true" />}>
        <span className="min-w-0 flex-1">{reconnect.emailAddress} was signed out and no longer receives new mail here.</span>
        <Button variant="outline" size="xs" loading={connecting !== null} onClick={() => void connect(reconnect.provider, reconnect.id)}>
          Reconnect
        </Button>
      </Banner>
    );
  }
  if (failing) {
    return (
      <Banner tone="warning" icon={<CircleAlert aria-hidden="true" />}>
        {failing.emailAddress}: {failing.lastSyncError ?? "New mail couldn't be loaded."} We&apos;ll keep trying.
      </Banner>
    );
  }
  if (importing) {
    return (
      <Banner tone="neutral" icon={<RefreshCw className="motion-safe:animate-spin" aria-hidden="true" />}>
        Importing recent mail from {importing.emailAddress}. You can start working while it finishes.
      </Banner>
    );
  }
  return null;
}

function Banner({ tone, icon, children }: { tone: "danger" | "warning" | "neutral"; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-2.5 border-b px-4 py-2 text-[13px] [&>svg]:size-4 [&>svg]:shrink-0",
        tone === "danger" && "border-danger-200 bg-danger-50 text-danger-700",
        tone === "warning" && "border-warning-200 bg-warning-50 text-warning-700",
        tone === "neutral" && "border-border bg-surface text-muted-foreground",
      )}
    >
      {icon}
      {children}
    </div>
  );
}

function ReaderSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col" role="status" aria-label="Opening conversation">
      <div className="flex h-12 shrink-0 items-center border-b border-border px-2">
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="Back to the list" onClick={onBack}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="mx-auto w-full max-w-3xl px-4 pt-6 sm:px-8">
        <Skeleton className="h-6 w-3/5" />
        <Skeleton className="mt-2.5 h-3.5 w-1/4" />
        <div className="mt-8 flex gap-3">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
        <div className="mt-6 space-y-2.5 sm:pl-11">
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-11/12" />
          <Skeleton className="h-3.5 w-4/5" />
          <Skeleton className="h-3.5 w-2/5" />
        </div>
      </div>
    </div>
  );
}

function ResizeHandle({ width, onResize }: { width: number; onResize: (width: number) => void }) {
  const drag = React.useRef<{ x: number; width: number } | null>(null);
  const clamp = (value: number) => Math.min(LIST_MAX, Math.max(LIST_MIN, Math.round(value)));
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="List width"
      aria-valuenow={width}
      aria-valuemin={LIST_MIN}
      aria-valuemax={LIST_MAX}
      tabIndex={0}
      onPointerDown={(event) => {
        drag.current = { x: event.clientX, width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current) onResize(clamp(drag.current.width + event.clientX - drag.current.x));
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        onResize(clamp(width + (event.key === "ArrowRight" ? 16 : -16)));
      }}
      className="absolute inset-y-0 -right-1 z-20 hidden w-2 cursor-col-resize touch-none transition-colors hover:bg-brand-500/20 focus-visible:bg-brand-500/40 focus-visible:outline-none xl:block"
    />
  );
}

const SHORTCUTS: [keys: string[], label: string][] = [
  [["J", "K"], "Next or previous conversation"],
  [["Enter"], "Open"],
  [["Esc"], "Close or clear selection"],
  [["R"], "Reply"],
  [["A"], "Reply to all"],
  [["F"], "Forward"],
  [["C"], "New message"],
  [["Ctrl", "Enter"], "Send"],
  [["E"], "Archive or restore"],
  [["S"], "Star"],
  [["U"], "Mark as unread"],
  [["X"], "Select"],
  [["I"], "Insights"],
  [["/"], "Search"],
];

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent aria-describedby={undefined} className="max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-[13px] sm:grid-cols-2">
          {SHORTCUTS.map(([keys, label]) => (
            <div key={label} className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="flex gap-1">
                {keys.map((key) => (
                  <Kbd key={key}>{key}</Kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
