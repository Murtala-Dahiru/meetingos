"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { useChat, useWatch } from "@/components/communicate/chat-provider";
import { EmojiPicker } from "@/components/communicate/emoji-picker";
import { PersonAvatar, PRESENCE_LABEL } from "@/components/communicate/shared";
import { Choice } from "@/components/communicate/create-dialogs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAccount } from "@/lib/account-context";
import { weekdayOfDayKey } from "@/lib/calendar/tz";
import { api } from "@/lib/communicate/client";
import type { Availability, ProfileSettings } from "@/lib/communicate/model";
import { displayDay, minuteOfDay } from "@/lib/display-clock";
import { cn } from "@/lib/utils";

const STATES: { value: Availability; label: string; hint: string }[] = [
  { value: "auto", label: "Automatic", hint: "Shows when you're here, in a call or in a meeting" },
  { value: "dnd", label: "Do not disturb", hint: "No notifications" },
  { value: "away", label: "Away", hint: "" },
  { value: "offline", label: "Appear offline", hint: "" },
];
const UNTIL: Record<string, () => string | null> = {
  none: () => null,
  hour: () => new Date(Date.now() + 3_600_000).toISOString(),
  today: () => minuteOfDay(new Date(), 0, 23 * 60 + 59).toISOString(),
  week: () => minuteOfDay(new Date(), (7 - weekdayOfDayKey(displayDay(Date.now()))) % 7, 23 * 60 + 59).toISOString(),
};

export function StatusMenu() {
  const account = useAccount();
  const me = useChat((chat) => chat.me);
  const mine = useChat((chat) => (chat.me ? chat.presence[chat.me] : undefined));
  const [open, setOpen] = React.useState(false);
  useWatch(me ? [me] : []);
  if (!account) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><button type="button" aria-label={`Your status: ${mine ? PRESENCE_LABEL[mine.state] : "unknown"}`} className="mr-0.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"><PersonAvatar id={me} name={account.name} size="sm" /></button></PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1rem)]">{open ? <StatusForm onDone={() => setOpen(false)} /> : null}</PopoverContent>
    </Popover>
  );
}

export function StatusForm({ onDone }: { onDone: () => void }) {
  const [settings, setSettings] = React.useState<ProfileSettings | null>(null);
  const [until, setUntil] = React.useState("today");
  const [problem, setProblem] = React.useState<string | null>(null);
  React.useEffect(() => {
    void api<ProfileSettings>("presence").then((result) => (result.ok ? setSettings(result.data) : setProblem(result.message)));
  }, []);
  async function save(change: Partial<ProfileSettings>, close = false) {
    const result = await api<ProfileSettings>("presence", { method: "PATCH", body: change });
    if (!result.ok) return setProblem(result.message);
    setSettings(result.data);
    if (close) onDone();
  }
  if (!settings) return <p className="text-[13px] text-muted-foreground">{problem ?? "Loading…"}</p>;
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Availability" className="-mx-2 space-y-px">
        {STATES.map((state) => (
          <button key={state.value} type="button" role="radio" aria-checked={settings.availability === state.value} onClick={() => void save({ availability: state.value, availabilityUntil: null })} className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left text-[13px] hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
            <Check className={cn("size-4 shrink-0 text-brand-600", settings.availability !== state.value && "invisible")} aria-hidden="true" />
            <span><span className="font-medium">{state.label}</span>{state.hint ? <span className="block text-caption text-muted-foreground">{state.hint}</span> : null}</span>
          </button>
        ))}
      </div>
      <form className="space-y-2 border-t pt-4" onSubmit={(event) => { event.preventDefault(); void save({ statusEmoji: settings.statusEmoji, statusText: settings.statusText, statusUntil: UNTIL[until]!() }, true); }}>
        <div className="flex gap-2">
          <EmojiPicker align="start" onPick={(statusEmoji) => setSettings({ ...settings, statusEmoji })}><Button variant="outline" size="icon" aria-label="Status emoji">{settings.statusEmoji || "🙂"}</Button></EmojiPicker>
          <div className="min-w-0 flex-1"><Input value={settings.statusText} onChange={(event) => setSettings({ ...settings, statusText: event.target.value })} maxLength={100} placeholder="What are you up to?" aria-label="Status text" /></div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1"><Choice aria-label="Clear status" value={until} onChange={setUntil} options={[{ value: "hour", label: "For an hour" }, { value: "today", label: "Today" }, { value: "week", label: "This week" }, { value: "none", label: "Until I clear it" }]} /></div>
          {settings.statusText || settings.statusEmoji ? <Button size="sm" variant="ghost" onClick={() => void save({ statusEmoji: "", statusText: "", statusUntil: null }, true)}>Clear</Button> : null}
          <Button size="sm" type="submit">Save</Button>
        </div>
      </form>
      {problem ? <p role="alert" className="text-caption text-danger-700">{problem}</p> : null}
    </div>
  );
}
