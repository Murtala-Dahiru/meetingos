"use client";

/**
 * Collaborative meeting notes — a block editor for the shared document and
 * the viewer's private notes.
 *
 * Every block saves with the version it was based on; if someone else edited
 * the same block first, the server rejects the stale write and the editor
 * converges to the authoritative version with a notice (never silently
 * losing text). Different blocks never conflict, so two people can type in
 * parallel. Remote edits stream in over SSE and appear block-by-block with
 * the editor's name. Snapshots capture named versions; any snapshot can be
 * restored.
 */

import * as React from "react";
import {
  CheckSquare,
  Eye,
  History,
  NotebookPen,
  Plus,
  Square,
  Trash2,
  Users,
} from "lucide-react";
import {
  EmptyHint,
  IconButton,
  PanelHeader,
} from "@/components/workspace/panel-primitives";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import type { NoteBlockDTO, WorkspaceState } from "@/lib/workspace/protocol";

type BlockType = NoteBlockDTO["type"];

const BLOCK_PLACEHOLDER: Record<BlockType, string> = {
  heading: "Heading",
  subheading: "Subheading",
  paragraph: "Write, or press Enter for a new block…",
  bullet: "List item",
  check: "To-do",
  quote: "Quote or note-to-self",
};

export function NotesPanel({ initialTab = "shared" }: { initialTab?: "shared" | "private" }) {
  const { state } = useWorkspace();
  const guest = state.permissions.isGuest;
  const [tab, setTab] = React.useState<"shared" | "private">(guest ? "shared" : initialTab);
  const doc = tab === "shared" ? state.notes.shared : state.notes.private;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<NotebookPen className="size-4 text-brand-600" aria-hidden="true" />}
        title="Notes"
        actions={
          <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setTab("shared")}
              className={`rounded-md px-2 py-1 transition-colors ${tab === "shared" ? "bg-background shadow-sm" : "text-muted-foreground"}`}
            >
              Shared
            </button>
            {!guest ? (
              <button
                type="button"
                onClick={() => setTab("private")}
                className={`rounded-md px-2 py-1 transition-colors ${tab === "private" ? "bg-background shadow-sm" : "text-muted-foreground"}`}
              >
                Private
              </button>
            ) : null}
          </div>
        }
      />
      {tab === "shared" ? (
        <p className="flex items-center gap-1.5 border-b bg-slate-50/60 px-3 py-1.5 text-[11px] text-muted-foreground">
          <Users className="size-3" aria-hidden="true" />
          Everyone in this meeting can edit — changes appear live for all participants.
        </p>
      ) : (
        <p className="flex items-center gap-1.5 border-b bg-slate-50/60 px-3 py-1.5 text-[11px] text-muted-foreground">
          <Eye className="size-3" aria-hidden="true" />
          Private to you — never shared, never broadcast.
        </p>
      )}
      {doc && doc.blocks.length > 0 ? (
        <NotesEditor key={`${tab}:${doc.id}`} doc={doc} visibility={tab} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <EmptyHint icon={<NotebookPen className="size-7" aria-hidden="true" />}>
            No notes yet.{" "}
            {tab === "private"
              ? "Private notes are visible only to you — perfect for candid observations."
              : "Start the shared document with the first block."}
          </EmptyHint>
          {doc ? (
            <div className="px-3 pb-3">
              <AddBlockRow visibility={tab} position={0} />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function NotesEditor({
  doc,
  visibility,
}: {
  doc: WorkspaceState["notes"]["shared"];
  visibility: "shared" | "private";
}) {
  const { state, mutate, setNotice } = useWorkspace();
  const [focusedId, setFocusedId] = React.useState<string | null>(null);
  const [localText, setLocalText] = React.useState<Record<string, string>>({});
  const [snapshotsOpen, setSnapshotsOpen] = React.useState(false);
  const timers = React.useRef(new Map<string, number>());

  const blocks = doc.blocks;
  const canEdit = state.permissions.canEditNotes;

  // Keep remote blocks that aren't being edited fresh; focused blocks keep
  // the local text (no caret jumps from remote updates).
  function textOf(block: NoteBlockDTO): string {
    const local = localText[block.id];
    return focusedId === block.id && local !== undefined ? local : block.text;
  }

  function scheduleSave(block: NoteBlockDTO, text: string, extra: Partial<NoteBlockDTO> = {}) {
    setLocalText((current) => ({ ...current, [block.id]: text }));
    const existing = timers.current.get(block.id);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(async () => {
      timers.current.delete(block.id);
      const base = blocks.find((entry) => entry.id === block.id);
      const outcome = await mutate({
        type: "notes.blockUpsert",
        docVisibility: visibility,
        block: {
          id: block.id,
          position: extra.position ?? block.position,
          blockType: extra.type ?? block.type,
          text,
          checked: extra.checked ?? block.checked,
          baseVersion: base?.version ?? 0,
        },
      });
      if (!outcome.ok && outcome.code === "conflict") {
        setNotice("Someone else edited that block first — their version is now shown.");
        setLocalText((current) => {
          const next = { ...current };
          delete next[block.id];
          return next;
        });
      } else {
        setLocalText((current) => {
          if (focusedId !== block.id) return current;
          const next = { ...current };
          delete next[block.id];
          return next;
        });
      }
    }, 450);
    timers.current.set(block.id, timer);
  }

  React.useEffect(() => {
    const map = timers.current;
    return () => {
      for (const timer of map.values()) window.clearTimeout(timer);
    };
  }, []);

  async function addBlock(afterPosition: number, type: BlockType = "paragraph") {
    await mutate({
      type: "notes.blockUpsert",
      docVisibility: visibility,
      block: {
        tempId: `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        position: afterPosition + 1,
        blockType: type,
        text: "",
        checked: false,
      },
    });
  }

  async function removeBlock(block: NoteBlockDTO) {
    await mutate({ type: "notes.blockDelete", docVisibility: visibility, blockId: block.id });
  }

  return (
    <>
      <div className="flex items-center justify-between border-b px-3 py-1.5">
        <span className="text-[11px] text-muted-foreground">
          {blocks.length} block{blocks.length === 1 ? "" : "s"} · autosaved
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSnapshotsOpen((open) => !open)}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
          >
            <History className="size-3.5" aria-hidden="true" />
            Versions {doc.snapshotCount > 0 ? `(${doc.snapshotCount})` : ""}
          </button>
          {canEdit ? (
            <button
              type="button"
              onClick={() =>
                void mutate({ type: "notes.snapshot", docVisibility: visibility, label: `Saved during ${state.meeting.state === "live" ? "the meeting" : "prep"}` })
              }
              className="rounded-md px-2 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-50"
            >
              Save version
            </button>
          ) : null}
        </div>
      </div>

      {snapshotsOpen ? <SnapshotList visibility={visibility} onDone={() => setSnapshotsOpen(false)} /> : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        <ol className="space-y-0.5">
          {blocks.map((block, index) => (
            <NoteBlockRow
              key={block.id}
              block={block}
              text={textOf(block)}
              canEdit={canEdit}
              remote={focusedId !== block.id && localText[block.id] === undefined}
              onFocus={() => setFocusedId(block.id)}
              onBlur={() => setFocusedId(null)}
              onChange={(text) => scheduleSave(block, text)}
              onTypeChange={(type) =>
                void mutate({
                  type: "notes.blockUpsert",
                  docVisibility: visibility,
                  block: {
                    id: block.id,
                    position: block.position,
                    blockType: type,
                    text: textOf(block),
                    checked: block.checked,
                    baseVersion: block.version,
                  },
                })
              }
              onToggleCheck={() =>
                void mutate({
                  type: "notes.blockUpsert",
                  docVisibility: visibility,
                  block: {
                    id: block.id,
                    position: block.position,
                    blockType: "check",
                    text: block.text,
                    checked: !block.checked,
                    baseVersion: block.version,
                  },
                })
              }
              onEnter={() => void addBlock(block.position, block.type === "check" || block.type === "bullet" ? block.type : "paragraph")}
              onEmptyBackspace={() => void removeBlock(block)}
              onRemove={() => void removeBlock(block)}
              showAddBelow={index === blocks.length - 1}
              onAddBelow={() => void addBlock(block.position)}
            />
          ))}
        </ol>
        {canEdit ? (
          <div className="pt-1.5">
            <AddBlockRow visibility={visibility} position={blocks.at(-1)?.position ?? 0} />
          </div>
        ) : null}
      </div>
    </>
  );
}

function NoteBlockRow({
  block,
  text,
  canEdit,
  remote,
  onFocus,
  onBlur,
  onChange,
  onTypeChange,
  onToggleCheck,
  onEnter,
  onEmptyBackspace,
  onRemove,
  showAddBelow,
  onAddBelow,
}: {
  block: NoteBlockDTO;
  text: string;
  canEdit: boolean;
  remote: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onChange: (text: string) => void;
  onTypeChange: (type: BlockType) => void;
  onToggleCheck: () => void;
  onEnter: () => void;
  onEmptyBackspace: () => void;
  onRemove: () => void;
  showAddBelow: boolean;
  onAddBelow: () => void;
}) {
  const ref = React.useRef<HTMLTextAreaElement | null>(null);

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [text]);

  const heading = block.type === "heading";
  const subheading = block.type === "subheading";
  const quote = block.type === "quote";

  return (
    <li className="group flex items-start gap-1.5 rounded-md px-1 py-0.5 hover:bg-muted/40">
      <div className="flex shrink-0 flex-col items-center pt-1.5">
        {block.type === "check" ? (
          <button
            type="button"
            aria-label={block.checked ? "Mark unchecked" : "Mark checked"}
            onClick={onToggleCheck}
            disabled={!canEdit}
            className={block.checked ? "text-emerald-600" : "text-muted-foreground hover:text-foreground"}
          >
            {block.checked ? <CheckSquare className="size-4" aria-hidden="true" /> : <Square className="size-4" aria-hidden="true" />}
          </button>
        ) : block.type === "bullet" ? (
          <span className="mt-2 size-1.5 rounded-full bg-muted-foreground/70" aria-hidden="true" />
        ) : null}
      </div>

      <textarea
        ref={ref}
        rows={1}
        disabled={!canEdit}
        value={text}
        placeholder={BLOCK_PLACEHOLDER[block.type]}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onEnter();
          } else if (event.key === "Backspace" && text === "") {
            event.preventDefault();
            onEmptyBackspace();
          }
        }}
        className={`w-full resize-none bg-transparent outline-none placeholder:text-muted-foreground/50 ${
          heading
            ? "text-lg font-semibold leading-tight"
            : subheading
              ? "text-[15px] font-semibold leading-snug"
              : quote
                ? "border-l-2 border-brand-300 pl-2.5 italic"
                : "text-sm leading-relaxed"
        } ${block.type === "check" && block.checked ? "text-muted-foreground line-through" : ""}`}
        style={{ height: "auto" }}
      />

      {canEdit ? (
        <div className="mt-0.5 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <BlockTypeMenu current={block.type} onChange={onTypeChange} />
          <IconButton label="Delete block" tone="danger" onClick={onRemove}>
            <Trash2 className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}

      {remote && block.updatedByName && block.text ? (
        <span className="mt-1 hidden shrink-0 text-[10px] text-muted-foreground/70 group-hover:block">
          {block.updatedByName}
        </span>
      ) : null}

      {showAddBelow ? (
        <button
          type="button"
          onClick={onAddBelow}
          aria-label="Add block below"
          className="mt-0.5 hidden shrink-0 text-muted-foreground/60 hover:text-foreground group-hover:block"
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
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
    { id: "check", label: "Checklist" },
    { id: "quote", label: "Quote" },
  ];
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Change block type"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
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
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted ${option.id === current ? "font-semibold text-brand-700" : ""}`}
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

function AddBlockRow({ visibility, position }: { visibility: "shared" | "private"; position: number }) {
  const { mutate } = useWorkspace();
  const [type, setType] = React.useState<BlockType>("paragraph");
  return (
    <div className="flex items-center gap-1.5 text-muted-foreground">
      <button
        type="button"
        onClick={() =>
          void mutate({
            type: "notes.blockUpsert",
            docVisibility: visibility,
            block: {
              tempId: `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
              position: position + 1,
              blockType: type,
              text: "",
              checked: false,
            },
          })
        }
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium hover:bg-muted hover:text-foreground"
      >
        <Plus className="size-3.5" aria-hidden="true" />
        Add {type === "check" ? "to-do" : type}
      </button>
      <select
        aria-label="Block type"
        value={type}
        onChange={(event) => setType(event.target.value as BlockType)}
        className="rounded-md border bg-background px-1.5 py-1 text-[11px] text-muted-foreground outline-none"
      >
        <option value="paragraph">Paragraph</option>
        <option value="heading">Heading</option>
        <option value="subheading">Subheading</option>
        <option value="bullet">Bullet</option>
        <option value="check">Checklist</option>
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
    <div className="border-b bg-slate-50/60 px-3 py-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Version history</h3>
        <button type="button" onClick={onDone} className="text-[11px] text-muted-foreground hover:text-foreground">
          Close
        </button>
      </div>
      {!snapshots ? (
        <p className="py-2 text-xs text-muted-foreground">Loading versions…</p>
      ) : snapshots.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">No saved versions yet — “Save version” captures the current notes.</p>
      ) : (
        <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto">
          {snapshots.map((snapshot) => (
            <li key={snapshot.id} className="flex items-center gap-2 rounded-md bg-background px-2 py-1.5 text-xs">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{snapshot.label || "Snapshot"}</p>
                <p className="text-[10px] text-muted-foreground">
                  {snapshot.savedByName} · {new Date(snapshot.createdAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })} · {snapshot.blocks} blocks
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
