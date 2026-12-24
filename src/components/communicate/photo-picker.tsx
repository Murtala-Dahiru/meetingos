"use client";

import * as React from "react";
import { useChat, useWatch } from "@/components/communicate/chat-provider";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/lib/account-context";
import { api, uploadPhoto } from "@/lib/communicate/client";

/** The person's own picture. It is cut to a square on this computer; nothing else of the file is sent. */
export function PhotoPicker() {
  const account = useAccount();
  const me = useChat((chat) => chat.me);
  const photo = useChat((chat) => (chat.me ? chat.presence[chat.me]?.photo : null));
  const [busy, setBusy] = React.useState<"add" | "remove" | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  useWatch(me ? [me] : []);
  if (!account) return null;

  async function change(file: File | null) {
    setProblem(null);
    setBusy(file ? "add" : "remove");
    const result = file ? await uploadPhoto(file) : await api("photo", { method: "DELETE" });
    setBusy(null);
    if (!result.ok) setProblem(result.message);
  }
  return (
    <div className="flex items-center gap-4">
      <Avatar name={account.name} src={photo ?? undefined} className="size-16 text-xl" aria-hidden="true" />
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" loading={busy === "add"} disabled={busy !== null} onClick={() => picker.current?.click()}>{photo ? "Change picture" : "Add a picture"}</Button>
          {photo ? <Button type="button" size="sm" variant="ghost" loading={busy === "remove"} disabled={busy !== null} onClick={() => void change(null)}>Remove</Button> : null}
        </div>
        <p role={problem ? "alert" : undefined} className={problem ? "text-caption text-danger-700" : "text-caption text-muted-foreground"}>{problem ?? "Seen by your colleagues and the people you write with."}</p>
        <input ref={picker} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Choose a picture" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void change(file); }} />
      </div>
    </div>
  );
}
