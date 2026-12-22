"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopilotChat } from "@/components/intelligence/copilot-chat";
import { contextFromPathname } from "@/lib/ai/client";
import { cn } from "@/lib/utils";

/**
 * Contextual Copilot — a floating launcher + side sheet mounted once in the
 * app shell, available from every module. The context (module, meeting) is
 * derived from the pathname and authorized again server-side per request.
 */
export function CopilotPanel() {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();
  const context = React.useMemo(() => contextFromPathname(pathname), [pathname]);
  const [conversationId, setConversationId] = React.useState<string | null>(null);

  // ⌘. / Ctrl+. toggles the Copilot anywhere in the app.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ".") {
        event.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Don't mount the launcher on the Intelligence module itself (it has the
  // full-page chat) or on marketing/auth surfaces. Derived from the pathname
  // only — no server/client branches (hydration must match).
  const hidden = pathname.startsWith("/memory") || !pathname.startsWith("/home") && !pathname.startsWith("/inbox") && !pathname.startsWith("/calendar") && !pathname.startsWith("/meetings") && !pathname.startsWith("/people");

  if (hidden) return null;

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open the MeetingOS Copilot"
          title="Copilot (⌘.)"
          className="fixed bottom-5 right-5 z-40 flex size-12 items-center justify-center rounded-full border border-brand-200 bg-brand-600 text-white shadow-lg shadow-brand-600/25 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2"
        >
          <Sparkles className="size-5" aria-hidden="true" />
        </button>
      )}

      <div
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l bg-background shadow-2xl transition-transform duration-200 ease-emphasized",
          open ? "translate-x-0" : "pointer-events-none translate-x-full",
        )}
        role="dialog"
        aria-label="MeetingOS Copilot"
        aria-hidden={!open}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="size-4 text-brand-500" aria-hidden="true" />
            Copilot
          </p>
          <Button variant="ghost" size="icon-sm" onClick={() => setOpen(false)} aria-label="Close Copilot">
            <X aria-hidden="true" />
          </Button>
        </div>
        <CopilotChat
          context={context}
          conversationId={conversationId}
          onConversationIdChange={setConversationId}
          compact
        />
      </div>

      {open && (
        <button
          type="button"
          aria-label="Close Copilot"
          className="fixed inset-0 z-40 bg-foreground/20 backdrop-blur-[1px]"
          onClick={() => setOpen(false)}
        />
      )}
    </>
  );
}
