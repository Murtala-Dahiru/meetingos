"use client";

import * as React from "react";

/**
 * Tabs of one browser tell each other which of them is in a call. Without
 * it a second tab would only offer "Join", and people would wonder where
 * the voice comes from.
 */

type News = { from: string; callId: string | null } | { from: string; ask: true };

export function useCallElsewhere(me: string | null, callId: string | null): string | null {
  const [elsewhere, setElsewhere] = React.useState<{ tab: string; callId: string } | null>(null);
  const mine = React.useRef(callId);
  const channel = React.useRef<{ post: () => void } | null>(null);

  React.useEffect(() => {
    if (!me || typeof BroadcastChannel === "undefined") return;
    const tab = crypto.randomUUID();
    const line = new BroadcastChannel(`meetingos-call-${me}`);
    const say = (news: News) => line.postMessage(news);
    line.onmessage = ({ data }: MessageEvent<News>) => {
      if ("ask" in data) {
        if (mine.current) say({ from: tab, callId: mine.current });
      } else setElsewhere((current) => (data.callId ? { tab: data.from, callId: data.callId } : current?.tab === data.from ? null : current));
    };
    const post = () => say({ from: tab, callId: mine.current });
    const bye = () => mine.current && say({ from: tab, callId: null });
    channel.current = { post };
    window.addEventListener("pagehide", bye);
    say({ from: tab, ask: true });
    return () => {
      bye();
      window.removeEventListener("pagehide", bye);
      line.close();
      channel.current = null;
      setElsewhere(null);
    };
  }, [me]);
  React.useEffect(() => {
    const before = mine.current;
    mine.current = callId;
    if (before !== callId) channel.current?.post();
  }, [callId]);

  return elsewhere && elsewhere.callId !== callId ? elsewhere.callId : null;
}
