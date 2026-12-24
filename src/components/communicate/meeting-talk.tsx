"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { MessagesSquare, Share } from "lucide-react";
import { ConversationPicker } from "@/components/communicate/message-dialogs";
import { conversationHref } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/communicate/client";
import type { MeetingTalk } from "@/lib/server/communicate/meetings";

/** From a meeting to the conversation about it, and its results into any conversation. */
export function MeetingTalkButtons({ meetingId, title, share }: { meetingId: string; title: string; share?: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [talk, setTalk] = React.useState<MeetingTalk | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);
  React.useEffect(() => {
    let gone = false;
    void api<MeetingTalk>(`meetings/${meetingId}`).then((result) => {
      if (result.ok && !gone) setTalk(result.data);
    });
    return () => {
      gone = true;
    };
  }, [meetingId]);
  if (!talk) return null;
  async function open() {
    setBusy(true);
    const result = await api<{ id: string }>(`meetings/${meetingId}`, { method: "POST" });
    setBusy(false);
    if (result.ok) router.push(conversationHref(result.data.id));
    else toast({ title: "Couldn't open a conversation", description: result.message, variant: "danger" });
  }
  return (
    <>
      {talk.conversation || talk.people > 0 ? <Button size="sm" variant="outline" loading={busy} onClick={() => void open()}>{busy ? null : <MessagesSquare aria-hidden="true" />} {talk.conversation ? "Open conversation" : "Discuss"}</Button> : null}
      {share && talk.hasResults ? <Button size="sm" variant="outline" onClick={() => setSharing(true)}><Share aria-hidden="true" /> Share results</Button> : null}
      {sharing ? <ShareResults meetingId={meetingId} title={title} first={talk.conversation?.id ?? null} onClose={() => setSharing(false)} /> : null}
    </>
  );
}

function ShareResults({ meetingId, title, first, onClose }: { meetingId: string; title: string; first: string | null; onClose: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [to, setTo] = React.useState(first);
  const [busy, setBusy] = React.useState(false);
  async function send() {
    if (!to) return;
    setBusy(true);
    const result = await api(`conversations/${to}/meetings`, { body: { do: "recap", meetingId } });
    setBusy(false);
    if (!result.ok) return toast({ title: "Not shared", description: result.message, variant: "danger" });
    onClose();
    toast({ title: "Results shared", variant: "success", action: { label: "Open", onClick: () => router.push(conversationHref(to)) } });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Share results</DialogTitle><DialogDescription>The confirmed summary, decisions and actions of “{title}” are posted in the conversation. Everybody in it can read them.</DialogDescription></DialogHeader>
        <ConversationPicker value={to} onChange={setTo} label="Share with" />
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!to} loading={busy} onClick={() => void send()}>Share</Button></div>
      </DialogContent>
    </Dialog>
  );
}
