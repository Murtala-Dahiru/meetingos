"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { DuplicatePerson, FieldChoices, MergePreview } from "@/lib/server/people/duplicates";
import { cn } from "@/lib/utils";
import { ListSkeleton, PersonMark, Quiet, send } from "./shared";

const FIELD_NAMES: Record<string, string> = { name: "Name", title: "Job title", phone: "Phone", location: "Location" };

/** Shows what a merge would do, lets the user settle differences, then does it. */
export function MergeDialog({ survivorId, mergedId, onClose, onMerged }: { survivorId: string; mergedId: string; onClose: () => void; onMerged: (survivorId: string) => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [pair, setPair] = React.useState({ survivorId, mergedId });
  const [preview, setPreview] = React.useState<MergePreview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [choices, setChoices] = React.useState<FieldChoices>({});
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    const controller = new AbortController();
    void send<{ preview: MergePreview }>("/api/people/merge", { body: { action: "preview", ...pair }, signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setPreview(result.ok ? result.preview : null);
      setError(result.ok ? null : result.message);
    });
    return () => controller.abort();
  }, [pair]);

  async function merge() {
    setBusy(true);
    const result = await send<{ mergeId: string }>("/api/people/merge", { body: { action: "execute", ...pair, choices } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    toast({
      title: "Merged into one person",
      variant: "success",
      action: {
        label: "Undo",
        onClick: () =>
          void send("/api/people/merge", { body: { action: "revert", mergeId: result.mergeId } }).then((undone) => {
            toast(undone.ok ? { title: "Merge undone", variant: "success" } : { title: "Couldn't undo the merge", description: undone.message, variant: "danger" });
            router.refresh();
          }),
      },
    });
    onClose();
    onMerged(pair.survivorId);
  }

  const swap = () => {
    setPreview(null);
    setChoices({});
    setPair({ survivorId: pair.mergedId, mergedId: pair.survivorId });
  };
  const gains = preview
    ? [
        preview.addresses.length ? `${preview.addresses.length === 1 ? "address" : "addresses and numbers"}: ${preview.addresses.join(", ")}` : null,
        preview.roles.length ? `roles: ${preview.roles.join("; ")}` : null,
        preview.tags.length ? `tags: ${preview.tags.join(", ")}` : null,
        preview.notes ? `${preview.notes} ${preview.notes === 1 ? "note" : "notes"}` : null,
        preview.followUps ? `${preview.followUps} ${preview.followUps === 1 ? "follow-up" : "follow-ups"}` : null,
        preview.meetings ? `${preview.meetings} meeting ${preview.meetings === 1 ? "invitation" : "invitations"}` : null,
      ].filter(Boolean)
    : [];

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Merge two people into one</DialogTitle>
          <DialogDescription>Only do this if they are the same person. You can undo it later under Duplicates and merges.</DialogDescription>
        </DialogHeader>
        {!preview ? error ? <Quiet>{error}</Quiet> : <ListSkeleton rows={3} /> : (
          <div className="max-h-[60vh] space-y-5 overflow-y-auto">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
              <PersonCard person={preview.survivor} caption="Kept" />
              <Button size="icon-sm" variant="ghost" aria-label="Keep the other one" title="Keep the other one" onClick={swap}><ArrowLeftRight aria-hidden="true" /></Button>
              <PersonCard person={preview.merged} caption="Merged into the other" />
            </div>
            {preview.fields.some((field) => field.conflict) ? (
              <div className="space-y-3">
                <p className="text-[13px] font-medium text-foreground">Choose what to keep</p>
                {preview.fields.filter((field) => field.conflict).map((field) => (
                  <fieldset key={field.field} className="grid grid-cols-2 gap-2">
                    <legend className="mb-1 text-caption text-muted-foreground">{FIELD_NAMES[field.field]}</legend>
                    {(["survivor", "merged"] as const).map((side) => (
                      <label key={side} className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[13px] text-foreground transition-colors hover:border-border-strong has-[:checked]:border-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500/60">
                        <input type="radio" name={field.field} className="accent-foreground" checked={(choices[field.field] ?? "survivor") === side} onChange={() => setChoices({ ...choices, [field.field]: side })} />
                        <span className="min-w-0 break-words">{side === "survivor" ? field.survivorValue : field.mergedValue}</span>
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>
            ) : null}
            {gains.length > 0 ? (
              <div className="text-[13px] leading-5 text-muted-foreground">
                <p className="font-medium text-foreground">{preview.survivor.name} also gets</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">{gains.map((item) => <li key={item} className="break-words">{item}</li>)}</ul>
              </div>
            ) : null}
            {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={!preview} onClick={() => void merge()}>Merge</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PersonCard({ person, caption }: { person: DuplicatePerson; caption?: string }) {
  return (
    <div className="flex h-full min-w-0 items-start gap-2.5 rounded-lg border p-3">
      {caption ? null : <PersonMark name={person.name} token={person.avatarToken} size="sm" />}
      <div className="min-w-0">
        {caption ? <p className="text-caption text-muted-foreground">{caption}</p> : null}
        <p className="break-words text-[13px] font-medium text-foreground">{person.name}</p>
        <p className="break-all text-caption text-muted-foreground">{person.emailAddress}</p>
        {person.title || person.organization ? <p className="break-words text-caption text-muted-foreground">{[person.title, person.organization].filter(Boolean).join(", ")}</p> : null}
      </div>
    </div>
  );
}

/** From a profile: find the other record of the same person. */
export function MergePicker({ contact, onClose }: { contact: { id: string; name: string }; onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = React.useState("");
  const [found, setFound] = React.useState<DuplicatePerson[] | null>(null);
  const [other, setOther] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (text.trim().length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void send<{ contacts: DuplicatePerson[] }>(`/api/people?basic=1&q=${encodeURIComponent(text.trim())}`, { signal: controller.signal }).then((result) => {
        if (!controller.signal.aborted) setFound(result.ok ? result.contacts.filter((item) => item.id !== contact.id) : []);
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [text, contact.id]);

  if (other) return <MergeDialog survivorId={contact.id} mergedId={other} onClose={onClose} onMerged={(id) => (id === contact.id ? router.refresh() : router.push(`/people/${id}`))} />;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Merge {contact.name} with</DialogTitle>
          <DialogDescription>Find the other record of the same person. You will see what changes first.</DialogDescription>
        </DialogHeader>
        <Input type="search" autoFocus aria-label="Search people" placeholder="Name or address" leadingIcon={<Search />} value={text} onChange={(event) => setText(event.target.value)} />
        <ul className="min-h-40">
          {(text.trim().length < 2 ? [] : (found ?? [])).map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => setOther(item.id)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60")}>
                <PersonMark name={item.name} token={item.avatarToken} size="sm" />
                <span className="min-w-0"><span className="block truncate text-[13px] font-medium text-foreground">{item.name}</span><span className="block truncate text-caption text-muted-foreground">{item.emailAddress}</span></span>
              </button>
            </li>
          ))}
          {text.trim().length >= 2 && found?.length === 0 ? <li><Quiet>Nobody else matches.</Quiet></li> : null}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
