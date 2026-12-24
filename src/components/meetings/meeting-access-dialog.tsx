"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { MeetingPeopleAccess } from "@/components/meetings/meeting-people-access";
import { RadioCard, RadioGroup } from "@/components/ui/radio-group";
import { type Door, doorOf, doorsOf, rulesOf, WHO } from "@/lib/meetings/share";
import type { OrganizationRules, RoomSettings } from "@/lib/meetings/use-host-controls";

type Access = RoomSettings & { hasPasscode: boolean; organization: OrganizationRules };

/** Who gets into a meeting and what they may do there, set before it starts. The same rules can be changed in the room. */
export function MeetingAccessDialog({ meeting, onClose }: { meeting: { id: string; title: string }; onClose: () => void }) {
  const [access, setAccess] = React.useState<Access | null>(null);
  const [passcode, setPasscode] = React.useState("");
  const [status, setStatus] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const url = `/api/meetings/${meeting.id}/host`;

  React.useEffect(() => {
    let active = true;
    void (async () => {
      const response = await fetch(url, { cache: "no-store" }).catch(() => null);
      const data = (await response?.json().catch(() => null)) as { ok: boolean; settings: RoomSettings; hasPasscode: boolean; organization: OrganizationRules } | null;
      if (!active) return;
      if (data?.ok) setAccess({ ...data.settings, hasPasscode: data.hasPasscode, organization: data.organization });
      else setStatus({ tone: "error", text: "The settings couldn't be loaded. Close this and try again." });
    })();
    return () => {
      active = false;
    };
  }, [url]);

  async function save(change: Partial<RoomSettings> & { passcode?: string | null }): Promise<boolean> {
    const before = access;
    const { passcode: code, ...rules } = change;
    setAccess((current) => current && { ...current, ...rules, ...(code === undefined ? {} : { hasPasscode: code !== null }) });
    setStatus(null);
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "settings", ...change }) }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok: boolean; message?: string } | null;
    if (data?.ok) setStatus({ tone: "ok", text: "Saved" });
    else {
      setAccess(before);
      setStatus({ tone: "error", text: data?.message ?? "That wasn't saved. Check your connection." });
    }
    return Boolean(data?.ok);
  }

  const who = (key: "screenSharePolicy" | "chatPolicy", label: string) =>
    access ? (
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={`access-${key}`} className="text-sm font-medium">{label}</label>
        <Select value={access[key]} onValueChange={(value) => void save({ [key]: value })}>
          <SelectTrigger id={`access-${key}`} className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>{WHO.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
    ) : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Access to “{meeting.title}”</DialogTitle>
          <DialogDescription>Changes are saved at once. You can change most of this in the meeting too.</DialogDescription>
        </DialogHeader>
        {access ? (
          <div className="min-w-0 space-y-4">
            <MeetingPeopleAccess meetingId={meeting.id} invitedOnly={access.invitedOnly} />
            <section aria-labelledby="access-door" className="space-y-2 border-t pt-4">
              <h3 id="access-door" className="text-sm font-semibold">Who can join</h3>
              <RadioGroup value={doorOf(access)} onValueChange={(door) => void save(rulesOf(door as Door))} aria-labelledby="access-door">
                {doorsOf(access.organization).map((door) => <RadioCard key={door.value} value={door.value} title={door.label} description={door.description} />)}
              </RadioGroup>
              {access.organization.waitingRoom ? <p className="text-xs text-muted-foreground">Your organization requires a waiting room.</p> : null}
            </section>
            <SwitchRow id="access-guests" title="Guests without an account" disabled={!access.organization.guests} description={!access.organization.guests ? "Your organization doesn't allow guests in meetings." : access.guestsAllowed ? "They join in the browser with a name of their choice." : "Everyone has to sign in to join."} checked={access.guestsAllowed} onCheckedChange={(on) => void save({ guestsAllowed: on })} />
            {who("screenSharePolicy", "Who may share a screen")}
            {who("chatPolicy", "Who may write in the chat")}
            <form
              className="space-y-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                void save({ passcode: passcode.trim() }).then((saved) => saved && setPasscode(""));
              }}
            >
              <label htmlFor="access-passcode" className="text-sm font-medium">Passcode</label>
              <p className="text-xs text-muted-foreground">{access.hasPasscode ? "One is set. It can't be shown again, only replaced or removed." : "None is set. With one, people who were not invited have to type it."}</p>
              <div className="flex gap-2">
                <Input id="access-passcode" value={passcode} onChange={(event) => setPasscode(event.target.value)} minLength={4} maxLength={100} placeholder="At least 4 characters" autoComplete="off" />
                <Button type="submit" variant="outline" disabled={passcode.trim().length < 4}>{access.hasPasscode ? "Replace" : "Set"}</Button>
                {access.hasPasscode ? <Button type="button" variant="ghost" onClick={() => void save({ passcode: null })}>Remove</Button> : null}
              </div>
            </form>
          </div>
        ) : status ? null : (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground" role="status"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Loading…</p>
        )}
        <p role={status?.tone === "error" ? "alert" : "status"} className={status?.tone === "error" ? "min-h-5 text-sm text-danger-700" : "min-h-5 text-sm text-muted-foreground"}>{status?.text}</p>
      </DialogContent>
    </Dialog>
  );
}
