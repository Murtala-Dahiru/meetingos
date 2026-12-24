"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { MessagesSquare } from "lucide-react";
import { useChat } from "@/components/communicate/chat-provider";
import { ConversationList } from "@/components/communicate/conversation-list";
import { ConversationView } from "@/components/communicate/conversation-view";
import { NewChannelDialog, NewMessageDialog } from "@/components/communicate/create-dialogs";
import { conversationHref } from "@/components/communicate/shared";
import { ShortcutsDialog } from "@/components/communicate/shortcuts-dialog";
import { go } from "@/components/communicate/nav";
import { CommunicateSettings } from "@/components/communicate/settings-dialog";
import { View } from "@/components/communicate/views";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { isChatView } from "@/lib/communicate/model";
import { cn } from "@/lib/utils";

/**
 * Communicate. The address holds the open conversation, thread and message.
 *
 *   phone     the list, then the conversation on its own
 *   tablet    list + conversation; thread and details in a drawer
 *   desktop   list + conversation + thread or details
 */
export function CommunicateWorkspace() {
  const section = usePathname().split("/")[2] ?? null;
  const params = useSearchParams();
  const empty = useChat((chat) => chat.list !== null && chat.list.length === 0);
  const [dialog, setDialog] = React.useState<"message" | "channel" | "settings" | "keys" | null>(null);
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === "/") {
        event.preventDefault();
        return setDialog((current) => (current === "keys" ? null : "keys"));
      }
      if (!event.altKey || event.ctrlKey || event.metaKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp") || document.querySelector("[role=dialog]")) return;
      event.preventDefault();
      // The list as it is on screen: filtered, sorted and folded.
      const rows = [...document.querySelectorAll<HTMLElement>("[data-conversation]")];
      const by = event.key === "ArrowDown" ? 1 : -1;
      const at = rows.findIndex((row) => row.dataset.conversation === section);
      for (let step = 1; step <= rows.length; step += 1) {
        const row = rows[((at === -1 && by === -1 ? 0 : at) + by * step + rows.length * 2) % rows.length]!;
        if (event.shiftKey && row.dataset.waiting === undefined) continue;
        row.scrollIntoView({ block: "nearest" });
        return go(conversationHref(row.dataset.conversation!));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [section]);
  const open = section !== null;
  const full = open && !isChatView(section);
  return (
    <div className={cn("flex overflow-hidden md:h-[calc(100dvh-var(--chrome-h))]", full ? "h-[calc(100dvh-var(--chrome-h))]" : "h-[calc(100dvh-var(--chrome-h)-3.5rem-env(safe-area-inset-bottom))]")}>
      <ConversationList active={section} onNew={setDialog} onSettings={() => setDialog("settings")} onKeys={() => setDialog("keys")} className={cn("w-full shrink-0 md:flex md:w-72 md:border-r lg:w-80", open && "hidden")} />
      <div className={cn("min-w-0 flex-1", open ? "flex" : "hidden md:flex")}>
        {section === null ? (
          <EmptyState
            className="m-auto"
            size="lg"
            icon={MessagesSquare}
            title={empty ? "Start your first conversation" : "Choose a conversation"}
            description={empty ? "Write to one person, or create a channel for a team, a project or a topic." : "Or start a new one."}
            actions={<><Button size="sm" onClick={() => setDialog("message")}>New message</Button><Button size="sm" variant="outline" onClick={() => setDialog("channel")}>New channel</Button></>}
          />
        ) : isChatView(section) ? <View key={section} id={section} /> : <ConversationView key={section} id={section} threadId={params.get("thread")} messageId={params.get("message")} />}
      </div>
      {dialog === "message" ? <NewMessageDialog onClose={() => setDialog(null)} /> : null}
      {dialog === "channel" ? <NewChannelDialog onClose={() => setDialog(null)} /> : null}
      {dialog === "keys" ? <ShortcutsDialog onClose={() => setDialog(null)} /> : null}
      {dialog === "settings" ? <CommunicateSettings onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
