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
/** Window event that opens the Copilot sheet (dispatched by the topbar). */
export const COPILOT_OPEN_EVENT = "meetingos:open-copilot";

/** The Copilot sheet is offered on the five work modules (Intelligence has its own full page). */
export function copilotAvailable(pathname: string) {
  return ["/home", "/inbox", "/calendar", "/meetings", "/people"].some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix + "/"),
  );
}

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

  // Escape closes the sheet (keyboard parity with other dialogs).
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // The topbar "Ask" button opens the panel through a window event.
  React.useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(COPILOT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(COPILOT_OPEN_EVENT, onOpen);
  }, []);

  // Don't mount the launcher on the Intelligence module itself (it has the
  // full-page chat) or on marketing/auth surfaces. Derived from the pathname
  // only — no server/client branches (hydration must match).
  const hidden = !copilotAvailable(pathname);

  if (hidden) return null;

  return (
    <>

      <div
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l bg-elevated transition-[transform,visibility] duration-200 ease-emphasized",
          // Off screen it must be gone, not just moved: its shadow and its controls too.
          open ? "translate-x-0 shadow-xl" : "pointer-events-none invisible translate-x-full",
        )}
        role="dialog"
        aria-modal={open || undefined}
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
          className="fixed inset-0 z-40 bg-inverse/40 backdrop-blur-[2px]"
          onClick={() => setOpen(false)}
        />
      )}
    </>
  );
}
