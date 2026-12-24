"use client";

import * as React from "react";
import { connectRealtime } from "@/lib/communicate/connect";
import { ChatClient, type ChatState, type ConversationState, type ConversationStore } from "@/lib/communicate/store";

/**
 * One connection per window, on every page: the unread count, incoming calls
 * and a running call don't depend on which module is open.
 */

const ChatContext = React.createContext<ChatClient | null>(null);

export function ChatProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [client] = React.useState(() => new ChatClient(connectRealtime));
  React.useEffect(() => (enabled ? client.start() : undefined), [client, enabled]);
  return <ChatContext.Provider value={client}>{children}</ChatContext.Provider>;
}

export function useChatClient(): ChatClient {
  const client = React.useContext(ChatContext);
  if (!client) throw new Error("useChatClient must be used within <ChatProvider>");
  return client;
}

/** `select` picks a stored value; it must not build a new object. */
export function useChat<T>(select: (state: ChatState) => T): T {
  const client = useChatClient();
  const read = () => select(client.get());
  return React.useSyncExternalStore(client.subscribe, read, read);
}

export function useConversation<T>(store: ConversationStore, select: (state: ConversationState) => T): T {
  const read = () => select(store.get());
  return React.useSyncExternalStore(store.subscribe, read, read);
}

/** Keeps the presence of these people current while the caller is on screen. */
export function useWatch(ids: string[]): void {
  const client = useChatClient();
  const key = [...new Set(ids)].sort().join(",");
  React.useEffect(() => (key ? client.watch(key.split(",")) : undefined), [client, key]);
}
