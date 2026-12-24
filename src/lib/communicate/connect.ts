import type { Connect } from "@/lib/communicate/store";
import type { ChatEvent } from "@/lib/communicate/model";

/** The socket. Loaded when somebody signed in needs it. */
export const connectRealtime: Connect = async ({ url, key, topic }, on) => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const channel = client.channel(topic, { config: { broadcast: { self: false } } });
  channel.on("broadcast", { event: "news" }, ({ payload }) => on.event(payload as ChatEvent));
  // It reconnects by itself; meanwhile the window asks more often.
  channel.subscribe((status) => on.up(status === "SUBSCRIBED"));
  return () => {
    void client.removeChannel(channel).then(() => client.realtime.disconnect());
  };
};
