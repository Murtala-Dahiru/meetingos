"use client";

/**
 * Meeting notes: one shared document everybody writes in, and private notes.
 *
 * Each paragraph is saved on its own, based on the version it was typed over.
 * Two people in different paragraphs never meet. In the same paragraph the
 * later save is refused and both texts stay on screen until the writer
 * chooses, so nobody's words disappear.
 */

import * as React from "react";
import { CheckSquare, Eye, History, NotebookPen, Plus, Square, Trash2, Users } from "lucide-react";
import { EmptyHint, IconButton, PanelHeader } from "@/components/workspace/panel-primitives";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { showTime } from "@/lib/display-clock";
import type { NoteBlockDTO, NoteDocDTO } from "@/lib/workspace/protocol";

type BlockType = NoteBlockDTO["type"];
type Visibility = NoteDocDTO["visibility"];

const BLOCK_PLACEHOLDER: Record<BlockType, string> = {
  heading: "Heading",
  subheading: "Subheading",
  paragraph: "Write, or press Enter for a new paragraph",
  bullet: "List item",
  check: "To-do",
  quote: "Quote",
};

const SAVE_AFTER_MS = 500;
const RETRY_MS = 4000;

export function NotesPanel() {
  const { state } = useWorkspace();
  const guest = state.permissions.isGuest;
  const [tab, setTab] = React.useState<Visibility>("shared");
  const doc = state.notes[tab] ?? state.notes.shared;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<NotebookPen className="size-4 text-brand-600" aria-hidden="true" />}
        title="Notes"
        actions={
          guest ? null : (
            <div className="flex items-center gap-1 rounded-lg bg-surface-strong p-0.5 text-xs font-medium">
              {(["shared", "private"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={tab === id}
                  onClick={() => setTab(id)}
                  className={`rounded-md px-2 py-1 capitalize transition-colors ${tab === id ? "bg-background shadow-sm" : "text-muted-foreground"}`}
                >
                  {id}
                </button>
              ))}
            </div>
          )
        }
      />
      <p className="flex items-center gap-1.5 border-b bg-surface/60 px-4 py-1.5 text-[11px] text-muted-foreground">
        {tab === "shared" ? <Users className="size-3" aria-hidden="true" /> : <Eye className="size-3" aria-hidden="true" />}
        {tab === "shared" ? "Everyone in this meeting can read and edit these notes." : "Only you can see these notes."}
      </p>
      <NotesEditor key={tab} doc={doc} visibility={tab} />
    </div>
  );
}

function NotesEditor({ doc, visibility }: { doc: NoteDocDTO; visibility: Visibility }) {
  const { state, mutate } = useWorkspace();
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const { blocks } = doc;
  const canEdit = state.permissions.canEditNotes;
  const canUseVersions = !state.permissions.isGuest;

  async function add(position: number, blockType: BlockType) {
    const outcome = await mutate({
      type: "notes.blockUpsert",
      docVisibility: visibility,
      block: { position, blockType, text: "", checked: false },
    });
    if (outcome.ok) setFocusId((outcome.result.block as NoteBlockDTO).id);
  }

  return (
    <>
      {canUseVersions ? (
        <div className="flex items-center justify-end gap-1 border-b px-3 py-1">
          <button
            type="button"
            aria-expanded={versionsOpen}
            onClick={() => setVersionsOpen((open) => !open)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-surface-strong"
          >
            <History className="size-3.5" aria-hidden="true" />
            Versions{doc.snapshotCount > 0 ? ` (${doc.snapshotCount})` : ""}
          </button>
          {blocks.length > 0 ? (
            <button
              type="button"
              onClick={() => void mutate({ type: "notes.snapshot", docVisibility: visibility, label: state.meeting.state === "live" ? "During the meeting" : "" })}
              className="rounded-md px-2 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-50"
            >
              Save version
            </button>
          ) : null}
        </div>
      ) : null}
      {versionsOpen ? <SnapshotList key={doc.snapshotCount} visibility={visibility} onDone={() => setVersionsOpen(false)} /> : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {blocks.length === 0 ? (
          <EmptyHint icon={<NotebookPen className="size-7" aria-hidden="true" />}>
            {visibility === "private" ? "Nothing here yet. What you write stays with you." : "No notes yet. The first line is yours."}
          </EmptyHint>
        ) : (
          <ol className="space-y-0.5">
            {blocks.map((block) => (
              <NoteBlockRow
                key={block.id}
                block={block}
                visibility={visibility}
                canEdit={canEdit}
                autoFocus={focusId === block.id}
                onAddBelow={(type) => void add(block.position + 1, type)}
              />
            ))}
          </ol>
        )}
        {canEdit ? <AddBlockRow onAdd={(type) => void add((blocks.at(-1)?.position ?? -1) + 1, type)} /> : null}
      </div>
    </>
  );
}

interface Draft {
  text: string;
  type: BlockType;
  checked: boolean;
  /** The version this was typed over. */
  base: number;
}

/** Holds what the person typed until the server has it. */
function useDraft(block: NoteBlockDTO, visibility: Visibility) {
  const { mutate, setNotice } = useWorkspace();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [conflict, setConflict] = React.useState<NoteBlockDTO | null>(null);
  const latest = React.useRef<Draft | null>(null);
  const timer = React.useRef<number | null>(null);
  const saving = React.useRef(false);
  const saveRef = React.useRef<() => Promise<void>>(async () => undefined);

  const keep = (next: Draft | null) => {
    latest.current = next;
    setDraft(next);
  };
  const later = (ms: number) => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveRef.current(), ms);
  };

  const save = async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const sent = latest.current;
    // One save at a time: the next one builds on the version this one makes.
    if (!sent || saving.current) return;
    saving.current = true;
    const { base, type, text, checked } = sent;
    const outcome = await mutate(
      { type: "notes.blockUpsert", docVisibility: visibility, block: { id: block.id, blockType: type, text, checked, baseVersion: base } },
      { quiet: true },
    );
    saving.current = false;
    if (outcome.ok) {
      if (latest.current === sent) return keep(null);
      if (latest.current) keep({ ...latest.current, base: (outcome.result.block as NoteBlockDTO).version });
      return later(SAVE_AFTER_MS);
    }
    if (outcome.code === "conflict") return setConflict(outcome.result?.block as NoteBlockDTO);
    if (outcome.code === "not-found") {
      keep(null);
      if (!text.trim()) return;
      // The paragraph was deleted meanwhile; the words are kept in a new one.
      await mutate({ type: "notes.blockUpsert", docVisibility: visibility, block: { position: block.position, blockType: type, text, checked } });
      return setNotice("Someone deleted that paragraph while you were writing. Your text was kept in a new one.");
    }
    if (outcome.code === "forbidden") return setNotice(outcome.message);
    later(RETRY_MS);
  };
  React.useEffect(() => {
    saveRef.current = save;
  });
  // Closing the panel or the page saves what is still waiting.
  React.useEffect(() => {
    const flush = () => void saveRef.current();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      if (timer.current) flush();
    };
  }, []);

  const shown = draft ?? block;
  return {
    shown,
    pending: draft !== null,
    conflict,
    change(patch: Partial<Omit<Draft, "base">>, now = false) {
      const { text, type, checked } = latest.current ?? block;
      keep({ text, type, checked, base: latest.current?.base ?? block.version, ...patch });
      if (!conflict) later(now ? 0 : SAVE_AFTER_MS);
    },
    keepMine() {
      if (latest.current && conflict) keep({ ...latest.current, base: conflict.version });
      setConflict(null);
      later(0);
    },
    keepTheirs() {
      setConflict(null);
      keep(null);
    },
  };
}

const TEXT_STYLE: Record<BlockType, string> = {
  heading: "text-lg font-semibold leading-tight",
  subheading: "text-[15px] font-semibold leading-snug",
  quote: "border-l-2 border-brand-300 pl-2.5 italic text-sm leading-relaxed",
  paragraph: "text-sm leading-relaxed",
  bullet: "text-sm leading-relaxed",
  check: "text-sm leading-relaxed",
};

function NoteBlockRow({
  block,
  visibility,
  canEdit,
  autoFocus,
  onAddBelow,
}: {
  block: NoteBlockDTO;
  visibility: Visibility;
  canEdit: boolean;
  autoFocus: boolean;
  onAddBelow: (type: BlockType) => void;
}) {
  const { mutate } = useWorkspace();
  const { shown, pending, conflict, change, keepMine, keepTheirs } = useDraft(block, visibility);
  const ref = React.useRef<HTMLTextAreaElement | null>(null);

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [shown.text]);
  React.useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const remove = () => void mutate({ type: "notes.blockDelete", docVisibility: visibility, blockId: block.id });

  return (
    <li className="group rounded-md px-1 py-0.5 hover:bg-surface">
      <div className="flex items-start gap-1.5">
        {shown.type === "check" ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={shown.checked}
            aria-label={shown.text || "To-do"}
            onClick={() => change({ checked: !shown.checked }, true)}
            disabled={!canEdit}
            className={`mt-0.5 shrink-0 ${shown.checked ? "text-success-600" : "text-muted-foreground hover:text-foreground"}`}
          >
            {shown.checked ? <CheckSquare className="size-4" aria-hidden="true" /> : <Square className="size-4" aria-hidden="true" />}
          </button>
        ) : shown.type === "bullet" ? (
          <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/70" aria-hidden="true" />
        ) : null}
        <textarea
          ref={ref}
          rows={1}
          readOnly={!canEdit}
          value={shown.text}
          maxLength={8000}
          aria-label={BLOCK_PLACEHOLDER[shown.type]}
          placeholder={BLOCK_PLACEHOLDER[shown.type]}
          onChange={(event) => change({ text: event.target.value })}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              onAddBelow(shown.type === "check" || shown.type === "bullet" ? shown.type : "paragraph");
            } else if (event.key === "Backspace" && shown.text === "") {
              event.preventDefault();
              remove();
            }
          }}
          className={`w-full resize-none bg-transparent outline-none placeholder:text-muted-foreground/50 ${TEXT_STYLE[shown.type]} ${
            shown.type === "check" && shown.checked ? "text-muted-foreground line-through" : ""
          }`}
        />
        {block.updatedByName && visibility === "shared" ? (
          <span className="mt-1 hidden max-w-24 shrink-0 truncate text-[10px] text-muted-foreground group-hover:block">
            {pending ? "Saving…" : block.updatedByName}
          </span>
        ) : null}
        {canEdit ? (
          <div className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            <BlockTypeMenu current={shown.type} onChange={(type) => change({ type }, true)} />
            <IconButton label="Delete paragraph" tone="danger" onClick={remove}>
              <Trash2 className="size-3.5" aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}
      </div>
      {conflict ? (
        <div role="alert" className="my-1 rounded-lg border border-warning-500 bg-warning-50 px-3 py-2 text-xs text-warning-700">
          <p className="font-medium">{conflict.updatedByName || "Someone"} changed this paragraph at the same time:</p>
          <p className="mt-1 whitespace-pre-wrap text-foreground">{conflict.text || "(emptied it)"}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={keepMine} className="rounded-md bg-ink px-2 py-1 font-semibold text-ink-foreground hover:bg-ink-hover">
              Keep mine
            </button>
            <button type="button" onClick={keepTheirs} className="rounded-md border bg-background px-2 py-1 font-medium text-foreground hover:bg-surface">
              Use theirs
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function BlockTypeMenu({ current, onChange }: { current: BlockType; onChange: (type: BlockType) => void }) {
  const [open, setOpen] = React.useState(false);
  const options: { id: BlockType; label: string }[] = [
    { id: "heading", label: "Heading" },
    { id: "subheading", label: "Subheading" },
    { id: "paragraph", label: "Paragraph" },
    { id: "bullet", label: "Bullet" },
    { id: "check", label: "To-do" },
    { id: "quote", label: "Quote" },
  ];
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Change block type"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-strong hover:text-foreground"
      >
        <span className="text-[11px] font-bold">{current === "paragraph" ? "¶" : current === "heading" ? "H" : current === "subheading" ? "h" : current === "check" ? "✓" : current === "quote" ? "❝" : "•"}</span>
      </button>
      {open ? (
        <>
          <button type="button" aria-label="Close" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <ul className="absolute right-0 top-8 z-20 w-36 overflow-hidden rounded-lg border bg-background py-1 shadow-lg">
            {options.map((option) => (
              <li key={option.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    if (option.id !== current) onChange(option.id);
                  }}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-surface-strong ${option.id === current ? "font-semibold text-brand-700" : ""}`}
                >
                  {option.label}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function AddBlockRow({ onAdd }: { onAdd: (type: BlockType) => void }) {
  const [type, setType] = React.useState<BlockType>("paragraph");
  return (
    <div className="flex items-center gap-1.5 pt-1.5 text-muted-foreground">
      <button
        type="button"
        onClick={() => onAdd(type)}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium hover:bg-surface-strong hover:text-foreground"
      >
        <Plus className="size-3.5" aria-hidden="true" />
        Add
      </button>
      <select
        aria-label="Kind of paragraph"
        value={type}
        onChange={(event) => setType(event.target.value as BlockType)}
        className="rounded-md border bg-background px-1.5 py-1 text-[11px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
      >
        <option value="paragraph">Paragraph</option>
        <option value="heading">Heading</option>
        <option value="subheading">Subheading</option>
        <option value="bullet">Bullet</option>
        <option value="check">To-do</option>
        <option value="quote">Quote</option>
      </select>
    </div>
  );
}

function SnapshotList({ visibility, onDone }: { visibility: "shared" | "private"; onDone: () => void }) {
  const { mutate } = useWorkspace();
  const [snapshots, setSnapshots] = React.useState<{ id: string; label: string; savedByName: string; createdAt: string; blocks: number }[] | null>(null);
  const [restoring, setRestoring] = React.useState<string | null>(null);

  // Snapshots are metadata-only in the state DTO; fetch details on open.
  const meetingId = useWorkspace().state.meeting.id;
  React.useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/meetings/${meetingId}/workspace/notes/snapshots?visibility=${visibility}`, { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { ok: boolean; snapshots: typeof snapshots };
        if (active && data.ok) setSnapshots(data.snapshots);
      } catch {
        if (active) setSnapshots([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [meetingId, visibility]);

  return (
    <div className="border-b bg-surface/60 px-3 py-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold text-muted-foreground">Version history</h3>
        <button type="button" onClick={onDone} className="text-[11px] text-muted-foreground hover:text-foreground">
          Close
        </button>
      </div>
      {!snapshots ? (
        <p className="py-2 text-xs text-muted-foreground">Loading versions…</p>
      ) : snapshots.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">No saved versions yet. “Save version” keeps the notes as they are now.</p>
      ) : (
        <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto">
          {snapshots.map((snapshot) => (
            <li key={snapshot.id} className="flex items-center gap-2 rounded-md bg-background px-2 py-1.5 text-xs">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{snapshot.label || "Saved version"}</p>
                <p className="text-[10px] text-muted-foreground">
                  {snapshot.savedByName} · {showTime(snapshot.createdAt, { dateStyle: "short", timeStyle: "short" })} · {snapshot.blocks} paragraphs
                </p>
              </div>
              <button
                type="button"
                disabled={restoring === snapshot.id}
                onClick={async () => {
                  setRestoring(snapshot.id);
                  const outcome = await mutate({ type: "notes.restore", docVisibility: visibility, snapshotId: snapshot.id });
                  if (outcome.ok) onDone();
                  setRestoring(null);
                }}
                className="shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50"
              >
                {restoring === snapshot.id ? "Restoring…" : "Restore"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
