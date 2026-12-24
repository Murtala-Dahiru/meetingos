"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, Loader2, Search, X } from "lucide-react";
import { go } from "@/components/communicate/nav";
import { conversationHref, iconButton } from "@/components/communicate/shared";
import { api } from "@/lib/communicate/client";
import type { ConversationStore } from "@/lib/communicate/store";
import type { MessageHit } from "@/lib/server/communicate/search";
import { cn } from "@/lib/utils";

/** Finds words in the open conversation, all of it and not only what is loaded, and goes from one to the next. */
export function FindBar({ store, content, onClose }: { store: ConversationStore; content: React.RefObject<HTMLElement | null>; onClose: () => void }) {
  const [text, setText] = React.useState("");
  const [found, setFound] = React.useState<{ q: string; hits: MessageHit[]; hasMore: boolean; problem?: string } | null>(null);
  const [at, setAt] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);
  const q = text.trim();
  const ready = q.length >= 2;

  const show = React.useCallback((hit: MessageHit | undefined) => {
    if (!hit) return;
    if (hit.threadRootId && !hit.alsoInMain) go(conversationHref(store.id, { thread: hit.threadRootId, message: hit.id }), true);
    else void store.jumpTo(hit.id, hit.seq);
  }, [store]);

  const load = React.useCallback(async (query: string, before?: string) => {
    const result = await api<{ messages: MessageHit[]; hasMore: boolean }>(`search?${new URLSearchParams({ q: query, in: store.id, ...(before ? { before } : {}) })}`);
    return result.ok ? result.data : { messages: [], hasMore: false, problem: result.message };
  }, [store.id]);

  React.useEffect(() => {
    if (!ready) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setBusy(true);
      const page = await load(q);
      if (!active) return;
      setBusy(false);
      setFound({ q, hits: page.messages, hasMore: page.hasMore, problem: "problem" in page ? page.problem : undefined });
      setAt(0);
      show(page.messages[0]);
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [load, q, ready, show]);

  useHighlight(content, ready ? q : "");
  React.useEffect(() => field.current?.focus(), []);

  const hits = ready && found ? found.hits : [];
  /** Newest first, so "up" goes back in time. */
  async function step(by: 1 | -1) {
    if (!found || hits.length === 0 || busy) return;
    let list = hits;
    let next = at + by;
    if (next >= list.length && found.hasMore) {
      setBusy(true);
      const page = await load(found.q, list.at(-1)!.createdAt);
      setBusy(false);
      list = [...list, ...page.messages];
      setFound({ ...found, hits: list, hasMore: page.hasMore });
    }
    next = (next + list.length) % list.length;
    setAt(next);
    show(list[next]);
  }

  return (
    <div role="search" aria-label="Find in this conversation" className="flex h-11 shrink-0 items-center gap-1 border-b bg-background px-3 animate-fade-in md:px-4">
      <Search className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
      <input
        ref={field}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void step(event.shiftKey ? -1 : 1);
          }
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        placeholder="Find in this conversation"
        aria-label="Find in this conversation"
        className="h-9 min-w-0 flex-1 bg-transparent px-1.5 text-base outline-none placeholder:text-subtle-foreground md:text-[13px]"
      />
      <span role="status" className="shrink-0 text-caption tabular-nums text-muted-foreground">
        {busy ? <Loader2 className="size-4 animate-spin" aria-label="Searching" /> : !ready || !found ? "" : found.problem ? found.problem : hits.length === 0 ? "Nothing found" : `${at + 1} of ${hits.length}${found.hasMore ? "+" : ""}`}
      </span>
      <button type="button" className={cn(iconButton, "ml-1")} disabled={hits.length === 0} onClick={() => void step(1)} aria-label="Earlier match" title="Earlier match (Enter)"><ChevronUp aria-hidden="true" /></button>
      <button type="button" className={iconButton} disabled={hits.length === 0} onClick={() => void step(-1)} aria-label="Later match" title="Later match (Shift+Enter)"><ChevronDown aria-hidden="true" /></button>
      <button type="button" className={iconButton} onClick={onClose} aria-label="Close search"><X aria-hidden="true" /></button>
    </div>
  );
}

/** Paints the words where they are. The messages themselves aren't touched, so nothing is drawn again. */
function useHighlight(content: React.RefObject<HTMLElement | null>, query: string): void {
  React.useEffect(() => {
    const root = content.current;
    const highlights = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined" ? CSS.highlights : null;
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!root || !highlights || terms.length === 0) return;
    const paint = () => {
      const ranges: Range[] = [];
      for (const message of root.querySelectorAll("[data-message]")) {
        const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node && ranges.length < 2_000; node = walker.nextNode()) {
          if ((node.parentElement?.closest("time,button") ?? null) !== null) continue;
          const words = node.nodeValue!.toLowerCase();
          for (const term of terms) {
            for (let from = words.indexOf(term); from !== -1; from = words.indexOf(term, from + term.length)) {
              const range = new Range();
              range.setStart(node, from);
              range.setEnd(node, from + term.length);
              ranges.push(range);
            }
          }
        }
      }
      highlights.set("chat-find", new Highlight(...ranges));
    };
    let frame = requestAnimationFrame(paint);
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      highlights.delete("chat-find");
    };
  }, [content, query]);
}
