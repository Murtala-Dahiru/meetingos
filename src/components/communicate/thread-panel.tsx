"use client";

import * as React from "react";
import { Bell, BellOff, CheckCircle2, X } from "lucide-react";
import { useChat, useConversation } from "@/components/communicate/chat-provider";
import { Composer } from "@/components/communicate/composer";
import { MessageSkeleton, TypingLine } from "@/components/communicate/conversation-view";
import { MessageItem, OutgoingItem } from "@/components/communicate/message-item";
import { iconButton, nameOfConversation, paneHeader } from "@/components/communicate/shared";
import { useMessageActions } from "@/components/communicate/use-message-actions";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useAccount } from "@/lib/account-context";
import type { ConversationDetail } from "@/lib/communicate/model";
import type { ConversationStore } from "@/lib/communicate/store";

export function ThreadPanel({ store, detail, rootId, messageId, onClose }: { store: ConversationStore; detail: ConversationDetail; rootId: string; messageId: string | null; onClose: () => void }) {
  const me = useChat((chat) => chat.me);
  const account = useAccount();
  const thread = useConversation(store, (state) => state.threads[rootId]);
  const outgoing = useConversation(store, (state) => state.outgoing);
  const { actions, editingId, translations, dialogs } = useMessageActions(store, detail, { inThread: true });
  const scroller = React.useRef<HTMLDivElement>(null);
  const stick = React.useRef(true);
  const [bright, setBright] = React.useState(messageId);
  const waiting = outgoing.filter((item) => item.threadRootId === rootId);
  const replies = thread?.replies ?? [];
  const last = replies.at(-1);
  const loaded = thread?.root != null && !(thread.loading && replies.length === 0 && thread.root.replyCount > 0);

  React.useEffect(() => {
    void store.openThread(rootId);
    return () => store.closeThread(rootId);
  }, [rootId, store]);
  React.useLayoutEffect(() => {
    if (!loaded) return;
    const target = messageId && messageId !== rootId ? document.getElementById(`message-${messageId}`) : null;
    if (bright && target) return target.scrollIntoView({ block: "center" });
    if (stick.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [bright, last?.id, loaded, messageId, rootId, waiting.length]);
  React.useEffect(() => {
    if (!bright || !loaded) return;
    const timer = window.setTimeout(() => setBright(null), 2_200);
    return () => window.clearTimeout(timer);
  }, [bright, loaded]);
  const lastSeq = last?.seq ?? 0;
  const readUntil = thread?.readUntil ?? 0;
  React.useEffect(() => {
    const look = () => lastSeq > readUntil && document.visibilityState === "visible" && document.hasFocus() && store.readThread(rootId, lastSeq);
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [lastSeq, readUntil, rootId, store]);

  const newLine = readUntil > 0 ? replies.find((reply) => reply.seq > readUntil && reply.senderId !== me)?.id : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={paneHeader}>
        <div className="min-w-0 flex-1"><h2 className="text-body font-semibold leading-5">Thread</h2><p className="truncate text-caption text-muted-foreground">{nameOfConversation(detail)}</p></div>
        {thread?.root?.resolvedAt ? <span className="flex items-center gap-1 text-caption font-medium text-success-700"><CheckCircle2 className="size-3.5" aria-hidden="true" />Resolved</span> : null}
        {thread?.root && detail.joined ? (
          <Tooltip content={thread.following ? "Stop notifying me" : "Notify me of replies"}><button type="button" className={iconButton} aria-pressed={thread.following} aria-label="Follow this thread" onClick={() => void store.follow(rootId, !thread.following)}>{thread.following ? <Bell aria-hidden="true" /> : <BellOff aria-hidden="true" />}</button></Tooltip>
        ) : null}
        <button type="button" className={iconButton} onClick={onClose} aria-label="Close thread"><X aria-hidden="true" /></button>
      </header>
      <div ref={scroller} onScroll={(event) => { const box = event.currentTarget; stick.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60; }} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
        {thread?.error ? (
          <div role="alert" className="flex flex-col items-center gap-3 px-6 py-10 text-center text-[13px] text-muted-foreground">{thread.error}<Button size="sm" variant="outline" onClick={() => void store.openThread(rootId)}>Try again</Button></div>
        ) : !thread?.root ? (
          <div className="pt-3"><MessageSkeleton rows={3} /></div>
        ) : (
          <>
            <MessageItem message={thread.root} first detail={detail} me={me} inThread editing={editingId === rootId} highlighted={false} translation={translations[rootId]} tabIndex={0} actions={actions} />
            <div className="mt-3 flex items-center gap-3 px-4 text-caption text-muted-foreground"><span>{thread.root.replyCount === 1 ? "1 reply" : `${thread.root.replyCount} replies`}</span><span className="h-px flex-1 bg-border" /></div>
            {thread.hasOlder ? <div className="py-2 text-center"><Button size="xs" variant="ghost" loading={thread.loading} onClick={() => { stick.current = false; void store.olderReplies(rootId); }}>Show earlier replies</Button></div> : null}
            {!loaded ? <div className="pt-3"><MessageSkeleton rows={2} /></div> : null}
            {replies.map((reply, index) => (
              <React.Fragment key={reply.id}>
                {reply.id === newLine ? <div className="mt-3 flex items-center gap-3 px-4 text-caption font-semibold text-brand-700"><span className="h-px flex-1 bg-brand-500" /><span>New</span></div> : null}
                <MessageItem message={reply} first={replies[index - 1]?.senderId !== reply.senderId || reply.id === newLine || new Date(reply.createdAt).getTime() - new Date(replies[index - 1]!.createdAt).getTime() > 300_000} detail={detail} me={me} inThread editing={editingId === reply.id} highlighted={bright === reply.id} translation={translations[reply.id]} tabIndex={0} actions={actions} />
              </React.Fragment>
            ))}
            {waiting.map((item, index) => <OutgoingItem key={item.clientId} item={item} name={account?.name ?? "You"} people={detail.members} me={me} first={index === 0 && last?.senderId !== me} onRetry={() => store.retry(item.clientId)} onDiscard={() => store.discard(item.clientId)} />)}
          </>
        )}
      </div>
      <TypingLine typingKey={`${store.id}:${rootId}`} detail={detail} />
      {detail.can.post && thread?.root && !thread.root.deletedAt ? <Composer store={store} detail={detail} threadRootId={rootId} placeholder="Reply" autoFocus /> : null}
      {dialogs}
    </div>
  );
}
