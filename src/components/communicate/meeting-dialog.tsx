"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { Choice } from "@/components/communicate/create-dialogs";
import { nameOfConversation } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { DateField, TimeField } from "@/components/ui/date-time";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account-context";
import { api } from "@/lib/communicate/client";
import type { ConversationDetail } from "@/lib/communicate/model";
import { displayZone, fromLocalInput, toLocalInput } from "@/lib/display-clock";

/** Makes an ordinary meeting, linked to the conversation, with its people invited. */
export function MeetingDialog({ detail, startNow, onClose }: { detail: ConversationDetail; startNow: boolean; onClose: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const account = useAccount();
  const [form, setForm] = React.useState(() => {
    const [day, time] = toLocalInput(new Date(Math.ceil((Date.now() + 30 * 60_000) / 1_800_000) * 1_800_000)).split("T") as [string, string];
    return { title: detail.kind === "direct" ? `${detail.title} and ${account?.name ?? "me"}` : `${detail.title} meeting`, day, time, minutes: "30", agenda: "" };
  });
  const [state, setState] = React.useState<{ busy?: "save" | "ai"; problem?: string; hint?: string }>({});
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));

  async function suggest() {
    setState({ busy: "ai" });
    const result = await api<{ useful: boolean; title: string; minutes: number; agenda: string[]; why: { text: string } | null }>("ai", { body: { task: "meeting", conversationId: detail.id } });
    if (!result.ok) return setState({ hint: result.message });
    if (!result.data.useful) return setState({ hint: "AI found nothing in this conversation that needs a meeting." });
    set({ title: result.data.title, minutes: String(result.data.minutes), agenda: result.data.agenda.join("\n") });
    setState({ hint: `Filled in by AI from this conversation. ${result.data.why?.text ?? ""} Check it before you create the meeting.` });
  }
  async function create() {
    const start = startNow ? null : fromLocalInput(`${form.day}T${form.time}`);
    if (!startNow && !start) return setState({ problem: "Choose a day and time." });
    setState({ busy: "save" });
    const result = await api<{ meetingId: string; joinPath: string; warnings: string[] }>(`conversations/${detail.id}/meetings`, {
      body: { do: "meet", title: form.title, startUtc: start?.toISOString(), durationMinutes: Number(form.minutes), timeZone: displayZone(), agenda: form.agenda.split("\n").map((line) => line.trim()).filter(Boolean) },
    });
    if (!result.ok) return setState({ problem: result.message });
    onClose();
    if (startNow) return router.push(result.data.joinPath);
    toast({ title: "Meeting scheduled", description: result.data.warnings[0] ?? "It's in your calendar, and the conversation knows.", variant: result.data.warnings.length ? "info" : "success", action: { label: "Open", onClick: () => router.push(`/meetings/${result.data.meetingId}`) } });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{startNow ? "Start a meeting now" : "Schedule a meeting"}</DialogTitle>
          <DialogDescription>{detail.kind === "direct" ? nameOfConversation(detail) : `Everybody in ${nameOfConversation(detail)}`} is invited. Agenda, notes and decisions are kept with the meeting.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <Button size="sm" variant="secondary" loading={state.busy === "ai"} onClick={() => void suggest()}>{state.busy === "ai" ? null : <Sparkles aria-hidden="true" />}Suggest from this conversation</Button>
          {state.hint ? <p role="status" className="text-[13px] leading-5 text-muted-foreground">{state.hint}</p> : null}
          <Field label="Title" htmlFor="chat-meeting-title"><Input value={form.title} onChange={(event) => set({ title: event.target.value })} maxLength={120} required /></Field>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {startNow ? null : <><Field label="Day" htmlFor="chat-meeting-day"><DateField value={form.day} onChange={(event) => set({ day: event.target.value })} required /></Field><Field label="Time" htmlFor="chat-meeting-time"><TimeField value={form.time} onChange={(event) => set({ time: event.target.value })} required /></Field></>}
            <Field label="Length" htmlFor="chat-meeting-length"><Choice value={form.minutes} onChange={(minutes) => set({ minutes })} options={[15, 30, 45, 60, 90].map((value) => ({ value: String(value), label: `${value} min` }))} /></Field>
          </div>
          <Field label="Agenda" htmlFor="chat-meeting-agenda" optional description="One point per line."><Textarea value={form.agenda} onChange={(event) => set({ agenda: event.target.value })} rows={3} /></Field>
          {state.problem ? <p role="alert" className="text-[13px] text-danger-700">{state.problem}</p> : null}
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={state.busy === "save"}>{startNow ? "Start meeting" : "Schedule"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
