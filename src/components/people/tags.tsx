"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { DirectoryOptions } from "@/lib/server/people/directory";
import { cn } from "@/lib/utils";
import { ColorPicker, ListSkeleton, Quiet, send, TagChip } from "./shared";

/** The user's tags and organizations, read when a dialog needs them. */
export function useOptions() {
  const [options, setOptions] = React.useState<DirectoryOptions | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    const result = await send<DirectoryOptions>("/api/people/tags");
    if (result.ok) setOptions({ tags: result.tags, organizations: result.organizations });
    setError(result.ok ? null : result.message);
  }, []);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set after the request, not during the effect
    void load();
  }, [load]);
  return { options, error, load };
}

/** Pick tags, or type a new one. */
export function TagPicker({ options, value, onChange, onCreated }: { options: DirectoryOptions | null; value: string[]; onChange: (ids: string[]) => void; onCreated: () => Promise<void> }) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const term = text.trim().toLowerCase();
  const tags = (options?.tags ?? []).filter((tag) => value.includes(tag.id) || !term || tag.label.toLowerCase().includes(term));
  const exact = options?.tags.find((tag) => tag.label.toLowerCase() === term);

  async function add() {
    if (!term || busy) return;
    if (exact) {
      onChange([...new Set([...value, exact.id])]);
      return setText("");
    }
    setBusy(true);
    const result = await send<{ tag: { id: string } }>("/api/people/tags", { body: { label: text.trim() } });
    if (result.ok) {
      await onCreated();
      onChange([...value, result.tag.id]);
      setText("");
    }
    setError(result.ok ? null : result.message);
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <Input
        id="tag-entry"
        aria-label="Find or create a tag"
        placeholder="Find or create a tag"
        className="pr-20"
        value={text}
        maxLength={40}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          void add();
        }}
        trailingSlot={
          term && !exact ? (
            <Button size="xs" variant="ghost" loading={busy} onClick={() => void add()}>
              Create
            </Button>
          ) : undefined
        }
      />
      {tags.length > 0 ? (
        <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
          {tags.map((tag) => {
            const on = value.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? value.filter((id) => id !== tag.id) : [...value, tag.id])}
                className={cn(
                  "inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                  on ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
                )}
              >
                {on ? <Check className="size-3 shrink-0" aria-hidden="true" /> : null}
                <span className="truncate">{tag.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
    </div>
  );
}

/** Rename, recolor or remove tags. */
export function TagManager({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const { options, error, load } = useOptions();
  const [editing, setEditing] = React.useState<{ id: string | null; label: string; colorToken: string } | null>(null);
  const [removing, setRemoving] = React.useState<{ id: string; label: string; people: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);

  async function change(url: string, init: Parameters<typeof send>[1], done: () => void) {
    setBusy(true);
    const result = await send(url, init);
    if (result.ok) {
      await load();
      done();
      router.refresh();
    }
    setProblem(result.ok ? null : result.message);
    setBusy(false);
    return result.ok;
  }
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const body = { label: editing.label, colorToken: editing.colorToken };
    void change(editing.id ? `/api/people/tags/${editing.id}` : "/api/people/tags", { method: editing.id ? "PATCH" : "POST", body }, () => setEditing(null));
  };
  const form = editing ? (
    <form onSubmit={save} className="space-y-3 rounded-lg border bg-surface p-3">
      <Input autoFocus aria-label="Tag name" value={editing.label} maxLength={40} required onChange={(event) => setEditing({ ...editing, label: event.target.value })} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ColorPicker label="Tag color" value={editing.colorToken} onChange={(colorToken) => setEditing({ ...editing, colorToken })} />
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setProblem(null); }}>Cancel</Button>
          <Button size="sm" type="submit" loading={busy} disabled={!editing.label.trim()}>Save</Button>
        </div>
      </div>
      {problem ? <p role="alert" className="text-[13px] text-danger-700">{problem}</p> : null}
    </form>
  ) : null;

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Tags</DialogTitle>
          <DialogDescription>Your own labels for people and organizations. Nobody else sees them.</DialogDescription>
        </DialogHeader>
        {options === null ? (
          error ? <Quiet>{error}</Quiet> : <ListSkeleton rows={3} />
        ) : (
          <div className="max-h-[50vh] overflow-y-auto">
            {options.tags.length === 0 && !editing ? <Quiet>No tags yet.</Quiet> : null}
            <ul className="divide-y">
              {options.tags.map((tag) =>
                editing?.id === tag.id ? (
                  <li key={tag.id} className="py-2">{form}</li>
                ) : (
                  <li key={tag.id} className="flex items-center gap-2 py-2">
                    <TagChip label={tag.label} colorToken={tag.colorToken} />
                    <span className="ml-auto text-caption tabular-nums text-muted-foreground">
                      {tag.people} {tag.people === 1 ? "person" : "people"}
                    </span>
                    <Button size="icon-xs" variant="ghost" aria-label={`Edit ${tag.label}`} onClick={() => { setProblem(null); setEditing({ id: tag.id, label: tag.label, colorToken: tag.colorToken }); }}>
                      <Pencil aria-hidden="true" />
                    </Button>
                    <Button size="icon-xs" variant="ghost" aria-label={`Delete ${tag.label}`} onClick={() => setRemoving(tag)}>
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </li>
                ),
              )}
            </ul>
          </div>
        )}
        {editing && editing.id === null ? form : (
          <Button size="sm" variant="outline" className="self-start" onClick={() => { setProblem(null); setEditing({ id: null, label: "", colorToken: "slate" }); }}>
            <Plus aria-hidden="true" /> New tag
          </Button>
        )}
        <ConfirmDialog
          open={removing !== null}
          onOpenChange={(open) => (open ? undefined : setRemoving(null))}
          title={`Delete “${removing?.label ?? ""}”?`}
          description="It is removed from everyone who has it. The people themselves stay."
          confirmLabel="Delete tag"
          tone="danger"
          loading={busy}
          onConfirm={() => void change(`/api/people/tags/${removing!.id}`, { method: "DELETE" }, () => setRemoving(null)).then((ok) => ok || toast({ title: "Couldn't delete the tag", variant: "danger" }))}
        />
      </DialogContent>
    </Dialog>
  );
}
