"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Bold, History, Italic, List, ListOrdered, Lock, MoreHorizontal, Pencil, Pin, Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import type { ContactNoteView } from "@/lib/server/people/notes";
import type { ContactProfile } from "@/lib/server/people/profile";
import { cn } from "@/lib/utils";
import { contactOp, Day, ListSkeleton, Quiet, Section, useSection } from "./shared";

const prose = "break-words text-body leading-6 text-foreground [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_ul]:list-disc [&_ul]:pl-5";

/** The HTML comes from the server, which removed everything but plain formatting. */
export function NoteBody({ body, format }: { body: string; format: "html" | "text" }) {
  return format === "text" ? <p className={cn(prose, "whitespace-pre-line")}>{body}</p> : <div className={prose} dangerouslySetInnerHTML={{ __html: body }} />;
}

const escapeText = (text: string) => text.split("\n").map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;") || "<br>"}</p>`).join("");

/** Notes on one person: private unless the author shares one with a workspace. */
export function ProfileNotes({ profile }: { profile: ContactProfile }) {
  const router = useRouter();
  const { toast } = useToast();
  const contactId = profile.contact.id;
  const [editing, setEditing] = React.useState<string | null>(null);
  const [history, setHistory] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const notes = [...profile.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));

  async function op(body: Record<string, unknown>, title: string) {
    setBusy(true);
    const result = await contactOp(contactId, body);
    setBusy(false);
    toast(result.ok ? { title, variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    router.refresh();
  }
  const finish = () => {
    setEditing(null);
    router.refresh();
  };

  return (
    <Section title="Notes" action={editing === "new" ? null : <Button size="xs" variant="ghost" onClick={() => setEditing("new")}><Plus aria-hidden="true" /> New note</Button>}>
      {editing === "new" ? <NoteEditor contactId={contactId} onDone={finish} /> : null}
      {notes.length === 0 && editing !== "new" ? <Quiet>Nothing noted yet. Notes are private until you share them.</Quiet> : null}
      <ul className="divide-y">
        {notes.map((note) =>
          editing === note.id ? (
            <li key={note.id}><NoteEditor contactId={contactId} note={note} onDone={finish} /></li>
          ) : (
            <li key={note.id} className="py-4">
              <NoteBody body={note.body} format={note.format} />
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
                {note.pinned ? <span className="inline-flex items-center gap-1"><Pin className="size-3" aria-hidden="true" /> Pinned</span> : null}
                <span className="inline-flex items-center gap-1">
                  {note.sharedWith ? <Users className="size-3" aria-hidden="true" /> : <Lock className="size-3" aria-hidden="true" />}
                  {note.sharedWith ? `Shared with ${note.sharedWith.name}` : "Only you"}
                </span>
                <span>{note.mine ? "You" : note.authorName}, <Day iso={note.updatedAt} /></span>
                {note.mine ? (
                  <span className="ml-auto flex items-center gap-0.5">
                    <Button size="icon-xs" variant="ghost" aria-label="Edit note" onClick={() => setEditing(note.id)}><Pencil aria-hidden="true" /></Button>
                    <NoteMenu note={note} workspaces={profile.workspaces} disabled={busy} onOp={op} onHistory={() => setHistory(note.id)} onRemove={() => setRemoving(note.id)} />
                  </span>
                ) : null}
              </div>
            </li>
          ),
        )}
      </ul>
      {history ? <NoteHistory contactId={contactId} noteId={history} onClose={() => setHistory(null)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? undefined : setRemoving(null))}
        title="Delete this note?"
        description="The note and its earlier versions are deleted and can't be brought back."
        confirmLabel="Delete note"
        tone="danger"
        loading={busy}
        onConfirm={() => void op({ op: "delete-note", noteId: removing }, "Note deleted").then(() => setRemoving(null))}
      />
    </Section>
  );
}

function NoteMenu({ note, workspaces, disabled, onOp, onHistory, onRemove }: { note: ContactNoteView; workspaces: { id: string; name: string }[]; disabled: boolean; onOp: (body: Record<string, unknown>, title: string) => Promise<void>; onHistory: () => void; onRemove: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" aria-label="Note actions" disabled={disabled}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onSelect={() => void onOp({ op: "pin-note", noteId: note.id, value: !note.pinned }, note.pinned ? "Unpinned" : "Pinned")}><Pin aria-hidden="true" /> {note.pinned ? "Unpin" : "Pin to top"}</DropdownMenuItem>
        {note.versionCount > 0 ? <DropdownMenuItem onSelect={onHistory}><History aria-hidden="true" /> Earlier versions</DropdownMenuItem> : null}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Who can read it</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={!note.sharedWith} onCheckedChange={() => note.sharedWith && void onOp({ op: "note-visibility", noteId: note.id, organizationId: null }, "Only you can read it now")}>Only you</DropdownMenuCheckboxItem>
        {workspaces.map((workspace) => (
          <DropdownMenuCheckboxItem key={workspace.id} checked={note.sharedWith?.id === workspace.id} onCheckedChange={() => void onOp({ op: "note-visibility", noteId: note.id, organizationId: workspace.id }, `Shared with ${workspace.name}`)}>
            <span className="truncate">Members of {workspace.name} who know this person</span>
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onRemove}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const TOOLS = [
  ["bold", "Bold", Bold],
  ["italic", "Italic", Italic],
  ["insertUnorderedList", "Bulleted list", List],
  ["insertOrderedList", "Numbered list", ListOrdered],
] as const;

/** Saves by itself a second after typing stops, one save at a time. */
function NoteEditor({ contactId, note, onDone }: { contactId: string; note?: ContactNoteView; onDone: () => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const saved = React.useRef({ id: note?.id ?? null, updatedAt: note?.updatedAt ?? null, body: "" });
  const queue = React.useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = React.useRef(0);
  const [state, setState] = React.useState<"idle" | "typing" | "saving" | "saved">("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [closing, setClosing] = React.useState(false);

  React.useEffect(() => {
    const element = box.current!;
    element.innerHTML = note ? (note.format === "html" ? note.body : escapeText(note.body)) : "";
    saved.current.body = element.innerHTML;
    element.focus();
    return () => window.clearTimeout(timer.current);
    // The editor owns its text once it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    if (state !== "typing" && state !== "saving" && !error) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state, error]);

  const save = () => {
    window.clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      const body = box.current?.innerHTML ?? saved.current.body;
      const empty = !box.current?.textContent?.trim();
      if (body === saved.current.body || (empty && !saved.current.id)) {
        setState("idle");
        return true;
      }
      if (empty) {
        setError("A note can't be empty. Delete it instead.");
        return false;
      }
      setState("saving");
      const result = await contactOp<{ note: { id: string; updatedAt: string } }>(contactId, { op: "save-note", noteId: saved.current.id, body, baseUpdatedAt: saved.current.updatedAt });
      if (!result.ok) {
        setState("typing");
        setError(result.message);
        return false;
      }
      saved.current = { ...result.note, body };
      setError(null);
      setState(box.current && box.current.innerHTML !== body ? "typing" : "saved");
      return true;
    });
    return queue.current;
  };
  const typed = () => {
    setState("typing");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 1000);
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-border-strong bg-background focus-within:ring-2 focus-within:ring-brand-500/40">
      <div role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5 border-b bg-surface px-1.5 py-1">
        {TOOLS.map(([command, label, Icon]) => (
          <Button
            key={command}
            size="icon-xs"
            variant="ghost"
            aria-label={label}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              box.current?.focus();
              document.execCommand(command);
              typed();
            }}
          >
            <Icon aria-hidden="true" />
          </Button>
        ))}
        <span role="status" className="ml-auto pr-2 text-caption text-muted-foreground">{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}</span>
      </div>
      <div
        ref={box}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Note"
        data-placeholder="What do you want to remember?"
        onInput={typed}
        onPaste={(event) => {
          event.preventDefault();
          document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
        }}
        className={cn(prose, "max-h-96 min-h-24 overflow-y-auto px-3 py-2.5 outline-none empty:before:text-subtle-foreground empty:before:content-[attr(data-placeholder)]")}
      />
      <div className="flex items-center justify-between gap-3 border-t px-3 py-2">
        {error ? <p role="alert" className="text-caption text-danger-700">{error}</p> : <p className="inline-flex items-center gap-1 text-caption text-muted-foreground">{note?.sharedWith ? `Shared with ${note.sharedWith.name}` : <><Lock className="size-3" aria-hidden="true" /> Only you</>}</p>}
        <span className="flex gap-2">
          {error ? <Button size="xs" variant="ghost" onClick={onDone}>Discard</Button> : null}
          <Button
            size="xs"
            loading={closing}
            onClick={async () => {
              setClosing(true);
              if (await save()) onDone();
              else setClosing(false);
            }}
          >
            Done
          </Button>
        </span>
      </div>
    </div>
  );
}

function NoteHistory({ contactId, noteId, onClose }: { contactId: string; noteId: string; onClose: () => void }) {
  const { data, error } = useSection<{ id: string; body: string; format: "html" | "text"; savedAt: string }[]>(`/api/people/${contactId}/sections?section=note-versions&note=${noteId}`);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Earlier versions</DialogTitle>
          <DialogDescription>Kept while you edit, at most one every ten minutes. Only you see them.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto">
          {error ? <Quiet>{error}</Quiet> : !data ? <ListSkeleton rows={2} /> : (
            <ul className="divide-y">{data.map((version) => <li key={version.id} className="py-3"><p className="mb-1.5 text-caption text-muted-foreground"><Day iso={version.savedAt} time /></p><NoteBody {...version} /></li>)}</ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
