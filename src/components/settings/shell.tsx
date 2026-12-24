"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Accessibility, Bell, Blocks, Building2, CalendarDays, Camera, ChevronLeft, CircleHelp, CreditCard, Globe, History, IdCard, Inbox, Lock, MessagesSquare, Network, Palette, Scale, Search, ShieldCheck, Sparkles, User, UserPlus, Users, Video, X, type LucideIcon } from "lucide-react";
import { SettingsStatus } from "@/components/settings/ui";
import { useAccount } from "@/lib/account-context";
import { findPage, groupsFor, pageHref, searchSettings, type SettingsHit, type Standing } from "@/lib/settings/catalog";
import { reportSave, saveSnapshot } from "@/lib/settings/sync";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = { user: User, "id-card": IdCard, palette: Palette, globe: Globe, accessibility: Accessibility, bell: Bell, inbox: Inbox, "messages-square": MessagesSquare, video: Video, camera: Camera, calendar: CalendarDays, sparkles: Sparkles, users: Users, building: Building2, "user-plus": UserPlus, network: Network, scale: Scale, history: History, shield: ShieldCheck, lock: Lock, blocks: Blocks, "credit-card": CreditCard, help: CircleHelp };
export function SettingsIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? CircleHelp;
  return <Icon className={cn("size-4 shrink-0", className)} strokeWidth={1.8} aria-hidden="true" />;
}

export function useStanding(): Standing {
  const active = useAccount()?.activeOrganization;
  return React.useMemo(() => ({ admin: active !== undefined && active.role !== "member", personal: active?.personal ?? true }), [active]);
}

/* ─── To the exact setting ──────────────────────────────────────────────── */

let stop: (() => void) | null = null;
/** Brings a setting into view once its page is there, and points it out. */
function reveal(id: string) {
  stop?.();
  const until = Date.now() + 8000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let marked: HTMLElement | null = null;
  stop = () => {
    clearTimeout(timer);
    if (marked) delete marked.dataset.found;
    stop = null;
  };
  const look = () => {
    const target = document.getElementById(id);
    // While a page streams in, its parts are there but not shown yet: going to those leads nowhere.
    if (!target || target.getClientRects().length === 0) {
      if (Date.now() < until) timer = setTimeout(look, 80);
      return;
    }
    marked = target;
    target.scrollIntoView({ block: target.offsetHeight > window.innerHeight * 0.7 ? "start" : "center" });
    target.focus({ preventScroll: true });
    target.dataset.found = "true";
    timer = setTimeout(() => stop?.(), 2200);
  };
  look();
}

/* ─── Shell ─────────────────────────────────────────────────────────────── */

/** Navigation and search on the left, one category on the right. On a phone, one after the other. */
export function SettingsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const current = findPage(pathname.split("/")[2] ?? "");

  React.useEffect(() => {
    if (saveSnapshot().state === "saved") reportSave("idle");
    const go = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (id) reveal(id);
    };
    go();
    window.addEventListener("hashchange", go);
    return () => {
      window.removeEventListener("hashchange", go);
      stop?.();
    };
  }, [pathname]);

  return (
    <div className="flex min-h-[calc(100svh-var(--chrome-h))] flex-col [--tab-bar-h:calc(3.5rem+env(safe-area-inset-bottom))] md:[--tab-bar-h:0px] lg:flex-row">
      <SettingsSidebar currentId={current?.id ?? null} />
      <div className="min-w-0 flex-1 px-4 pb-16 pt-5 sm:px-6 lg:px-12 lg:pt-8">
        <div className="mx-auto max-w-3xl">
          {current ? (
            <Link href="/settings" className="-ml-2 mb-3 inline-flex h-11 items-center gap-1 rounded-lg px-2 text-body font-medium text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 lg:hidden">
              <ChevronLeft className="size-4" aria-hidden="true" />
              All settings
            </Link>
          ) : null}
          {children}
        </div>
      </div>
      <SettingsStatus />
    </div>
  );
}

const navItem = "flex min-h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60";

export function SettingsSidebar({ currentId }: { currentId: string | null }) {
  const standing = useStanding();
  const groups = React.useMemo(() => groupsFor(standing), [standing]);
  const nav = React.useRef<HTMLElement>(null);
  // The menu is longer than most screens: keep the open page in it, without moving the page itself.
  React.useEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>("[aria-current=page]")?.parentElement;
    if (!nav.current || !active) return;
    const box = nav.current.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.top < box.top || item.bottom > box.bottom) nav.current.scrollTop += item.top - box.top - box.height / 3;
  }, [currentId]);
  return (
    <aside className={cn("shrink-0 border-b lg:sticky lg:top-[var(--chrome-h)] lg:flex lg:h-[calc(100svh-var(--chrome-h))] lg:w-64 lg:flex-col lg:border-b-0 lg:border-r", currentId && "max-lg:hidden", "max-lg:border-b-0")}>
      <div className="px-4 pt-5 sm:px-6 lg:px-3 lg:pt-6">
        <p className="mb-3 hidden px-2.5 text-title-3 font-semibold text-foreground lg:block">Settings</p>
        <h1 className={cn("mb-3 text-title-2 font-semibold text-foreground lg:hidden", currentId && "hidden")}>Settings</h1>
        <SettingsSearch standing={standing} />
      </div>
      <nav ref={nav} aria-label="Settings" className="mt-3 hidden min-h-0 flex-1 overflow-y-auto px-3 pb-6 lg:block">
        {groups.map((group) => (
          <div key={group.id} className="mt-3 first:mt-0">
            <h2 id={`nav-${group.id}`} className="px-2.5 pb-1 pt-1 text-caption font-medium text-subtle-foreground">{group.name}</h2>
            <ul aria-labelledby={`nav-${group.id}`} className="space-y-px">
              {group.pages.map((page) => {
                const active = page.id === currentId;
                return (
                  <li key={page.id}>
                    <Link href={pageHref(page.id)} aria-current={active ? "page" : undefined} className={cn(navItem, active ? "bg-brand-50 font-semibold text-brand-700" : "font-medium text-muted-foreground hover:bg-surface-strong/80 hover:text-foreground")}>
                      <SettingsIcon name={page.icon} />
                      <span className="truncate">{page.name}</span>
                    </Link>
                    {active && page.settings.length > 1 ? (
                      <ul aria-label={`On the page ${page.name}`} className="my-1 ml-[1.1rem] border-l pl-2.5">
                        {page.settings.map((setting) => (
                          <li key={setting.id}>
                            <a href={`#${setting.id}`} onClick={() => reveal(setting.id)} className="block truncate rounded-md px-2 py-1 text-[13px] leading-5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">{setting.title}</a>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}

/** Finds settings by what they are called, or what people call them. */
export function SettingsSearch({ standing }: { standing: Standing }) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [at, setAt] = React.useState(0);
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useId();
  const hits = React.useMemo(() => searchSettings(query, standing), [query, standing]);
  const asked = open && query.trim() !== "";

  React.useEffect(() => {
    // "/" goes to the search of the page, as in Inbox.
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  function pick(hit: SettingsHit) {
    setQuery("");
    setOpen(false);
    router.push(hit.href);
    const id = hit.href.split("#")[1];
    if (id) reveal(id);
  }
  function key(event: React.KeyboardEvent) {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      setQuery("");
    } else if (asked && hits.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setAt((at + (event.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (event.key === "Enter" && asked && hits[at]) {
      event.preventDefault();
      pick(hits[at]);
    }
  }

  return (
    <div className="relative" onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" aria-hidden="true" />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="Search settings"
        aria-expanded={asked}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={asked && hits[at] ? `${list}-${at}` : undefined}
        placeholder="Search settings"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onFocus={() => setOpen(true)}
        onKeyDown={key}
        onChange={(event) => {
          setQuery(event.target.value);
          setAt(0);
          setOpen(true);
        }}
        className="h-11 w-full rounded-lg border bg-background pl-8.5 pr-9 text-base text-foreground placeholder:text-subtle-foreground focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/15 lg:h-9 lg:text-[13px]"
      />
      {query ? <button type="button" aria-label="Clear the search" onClick={() => { setQuery(""); input.current?.focus(); }} className="absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 lg:size-7"><X className="size-4" aria-hidden="true" /></button> : null}
      <div className={cn("absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-xl border bg-popover shadow-lg lg:w-80", !asked && "hidden")}>
        <ul id={list} role="listbox" aria-label="Settings found" className="max-h-[min(26rem,60svh)] overflow-y-auto p-1.5">
          {hits.map((hit, index) => (
            <li key={hit.key} id={`${list}-${index}`} role="option" aria-selected={index === at} onPointerMove={() => setAt(index)} onPointerDown={(event) => event.preventDefault()} onClick={() => pick(hit)} className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5", index === at && "bg-surface-strong")}>
              <SettingsIcon name={hit.icon} className="text-muted-foreground" />
              <span className="min-w-0">
                <span className="block truncate text-body font-medium text-foreground">{hit.title}</span>
                <span className="block truncate text-caption text-muted-foreground">{hit.place}</span>
              </span>
            </li>
          ))}
        </ul>
        {asked && hits.length === 0 ? <p role="status" className="px-4 pb-4 pt-2 text-[13px] leading-5 text-muted-foreground">No setting fits “{query.trim()}”. Try another word, like “camera” or “password”.</p> : null}
      </div>
    </div>
  );
}

/** /settings itself: every category, for phones and for looking around. */
export function SettingsOverview() {
  const standing = useStanding();
  return (
    <>
      <div className="hidden lg:block">
        <h1 className="text-title-2 font-semibold text-foreground">All settings</h1>
        <p className="mt-1 text-body text-muted-foreground">Yours follow you to every device. Those of the organization are changed by its admins.</p>
      </div>
      <div className="space-y-8 lg:mt-8">
        {groupsFor(standing).map((group) => (
          <section key={group.id} aria-labelledby={`all-${group.id}`}>
            <h2 id={`all-${group.id}`} className="border-b pb-2 text-[15px] font-semibold text-foreground">{group.name}</h2>
            <ul className="grid gap-x-10 sm:grid-cols-2">
              {group.pages.map((page) => (
                <li key={page.id} className="border-b">
                  <Link href={pageHref(page.id)} className="group flex min-h-16 items-center gap-3.5 py-3 focus-visible:rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                    <SettingsIcon name={page.icon} className="size-[18px] text-muted-foreground group-hover:text-brand-600" />
                    <span className="min-w-0">
                      <span className="block text-body font-medium text-foreground group-hover:text-brand-700">{page.name}</span>
                      <span className="block text-[13px] leading-5 text-muted-foreground">{page.description}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
