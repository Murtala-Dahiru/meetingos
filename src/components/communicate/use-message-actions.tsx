"use client";

import * as React from "react";
import { useCalls } from "@/components/communicate/call-layer";
import { ForwardDialog, VersionsDialog } from "@/components/communicate/message-dialogs";
import { conversationHref } from "@/components/communicate/shared";
import { go } from "@/components/communicate/nav";
import type { MessageActions } from "@/components/communicate/message-item";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/communicate/client";
import { decodeMentions } from "@/lib/communicate/format";
import type { ConversationDetail, MessageView } from "@/lib/communicate/model";
import type { ConversationStore } from "@/lib/communicate/store";

export interface Translation {
  text?: string;
  language?: string;
  problem?: string;
}

const languageName = () => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(navigator.language) ?? "English";
  } catch {
    return "English";
  }
};

/** What can be done with a message, the same in the conversation and in a thread. */
export function useMessageActions(store: ConversationStore, detail: ConversationDetail | null, options: { inThread?: boolean; reply?: (message: MessageView) => void }) {
  const { toast } = useToast();
  const { start, join } = useCalls();
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<MessageView | null>(null);
  const [forwarding, setForwarding] = React.useState<MessageView | null>(null);
  const [versionsOf, setVersionsOf] = React.useState<MessageView | null>(null);
  const [translations, setTranslations] = React.useState<Record<string, Translation>>({});
  const asGuest = detail?.asGuest ?? true;
  const { inThread, reply } = options;

  const actions = React.useMemo<MessageActions>(() => {
    const tell = async (work: Promise<{ ok: boolean; message?: string }>, done?: string) => {
      const result = await work;
      if (!result.ok) toast({ title: "That didn't work", description: result.message, variant: "danger" });
      else if (done) toast({ title: done });
      return result.ok;
    };
    return {
      react: (message, emoji) => void tell(store.react(message.id, emoji, !message.reactions.some((reaction) => reaction.emoji === emoji && reaction.mine))),
      reply,
      thread: inThread ? undefined : (message) => go(conversationHref(store.id, { thread: message.threadRootId ?? message.id })),
      startEdit: (message) => setEditingId(message?.id ?? null),
      edit: async (message, body) => {
        const saved = await tell(store.edit(message.id, body));
        if (saved) setEditingId(null);
        return saved;
      },
      remove: setRemoving,
      pin: (message) => void tell(store.pin(message.id, !message.pinnedAt), message.pinnedAt ? undefined : "Pinned for everybody here"),
      save: (message) => void tell(store.save(message.id, !message.saved), message.saved ? undefined : "Saved. You'll find it under Saved."),
      resolve: (message) => void tell(store.resolve(message.id, !message.resolvedAt)),
      forward: setForwarding,
      versions: setVersionsOf,
      translate: asGuest
        ? undefined
        : async (message) => {
            setTranslations((current) => ({ ...current, [message.id]: {} }));
            const result = await api<{ text: string; language: string }>("ai", { body: { task: "translate", conversationId: store.id, messageId: message.id, language: languageName() } });
            setTranslations((current) => ({ ...current, [message.id]: result.ok ? result.data : { problem: result.message } }));
          },
      followUp: asGuest
        ? undefined
        : (message) => {
            const text = decodeMentions(message.body, (id) => message.mentions.find((person) => person.id === id)?.name ?? "someone").text.replace(/\s+/g, " ").trim();
            void tell(api("ai", { body: { task: "follow-up", conversationId: store.id, messageId: message.id, title: (text || message.files[0]?.name || `Message from ${message.senderName}`).slice(0, 180) } }), "Added to your follow-ups");
          },
      jump: (id, seq) => void store.jumpTo(id, seq).then((found) => found || toast({ title: "That message is no longer here", variant: "info" })),
      call: (media) => void start(store.id, media),
      joinCall: (callId) => void join(callId),
    };
  }, [asGuest, inThread, join, reply, start, store, toast]);

  const dialogs = (
    <>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Delete this message?"
        description="It disappears for everybody, with its files and earlier versions. This can't be undone."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          const message = removing!;
          setRemoving(null);
          void store.remove(message.id).then((result) => result.ok || toast({ title: "Not deleted", description: result.message, variant: "danger" }));
        }}
      />
      {forwarding ? <ForwardDialog message={forwarding} onClose={() => setForwarding(null)} /> : null}
      {versionsOf ? <VersionsDialog message={versionsOf} onClose={() => setVersionsOf(null)} /> : null}
    </>
  );
  return { actions, editingId, translations, dialogs };
}
