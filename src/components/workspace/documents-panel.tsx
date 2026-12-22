"use client";

/**
 * The document center — files and links attached to the meeting, with
 * server-enforced access levels (participants / hosts), inline preview for
 * safe formats (PDF, images, text), and page-anchored annotations that
 * never mutate the original file. Documents link to agenda items,
 * decisions and actions so the meeting's evidence stays connected.
 */

import * as React from "react";
import {
  ExternalLink,
  Eye,
  FileText,
  FileType2,
  Image as ImageIcon,
  Link2,
  MessageSquarePlus,
  Paperclip,
  Pin,
  Trash2,
  Upload,
} from "lucide-react";
import {
  Chip,
  EmptyHint,
  IconButton,
  MiniInput,
  PanelHeader,
} from "@/components/workspace/panel-primitives";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import type { DocumentDTO } from "@/lib/workspace/protocol";

const PREVIEWABLE = ["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain", "text/markdown", "text/csv"];

function fileIcon(mime: string) {
  if (mime.startsWith("image/")) return ImageIcon;
  return FileText;
}

function formatSize(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentsPanel({ onStage }: { onStage?: (document: DocumentDTO) => void }) {
  const { state } = useWorkspace();
  const { documents, permissions } = state;
  const [uploading, setUploading] = React.useState(false);
  const [linkOpen, setLinkOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<DocumentDTO | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  async function upload(file: File, accessLevel: "participants" | "hosts") {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("accessLevel", accessLevel);
      const response = await fetch(`/api/meetings/${state.meeting.id}/workspace/documents/upload`, {
        method: "POST",
        body: form,
      });
      const data = (await response.json().catch(() => null)) as { ok: boolean; message?: string } | null;
      if (!data?.ok) {
        setError(data?.message ?? "The upload failed.");
      }
    } catch {
      setError("The upload failed — check your connection.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<FileType2 className="size-4 text-brand-600" aria-hidden="true" />}
        title="Documents"
        count={documents.length}
        actions={
          permissions.canAddDocuments ? (
            <>
              <IconButton label="Upload file" tone="brand" onClick={() => fileInputRef.current?.click()}>
                <Upload className="size-4" aria-hidden="true" />
              </IconButton>
              <IconButton label="Add link" onClick={() => setLinkOpen((open) => !open)}>
                <Link2 className="size-4" aria-hidden="true" />
              </IconButton>
            </>
          ) : null
        }
      />

      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        accept=".pdf,.docx,.xlsx,.pptx,.doc,.xls,.ppt,.txt,.md,.csv,.png,.jpg,.jpeg,.gif,.webp"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file, "participants");
        }}
      />

      {uploading ? (
        <p className="border-b bg-slate-50 px-3 py-1.5 text-[11px] text-muted-foreground">Uploading…</p>
      ) : null}
      {error ? (
        <p role="alert" className="border-b bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
          {error}
        </p>
      ) : null}
      {linkOpen ? <AddLinkForm onDone={() => setLinkOpen(false)} /> : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {documents.length === 0 ? (
          <EmptyHint icon={<Paperclip className="size-7" aria-hidden="true" />}>
            No documents yet. Upload files or attach links — the agenda, decisions and actions can reference them.
          </EmptyHint>
        ) : (
          <ul className="divide-y">
            {documents.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                canManage={permissions.canManageDocumentAccess}
                canRemove={doc.uploaderName === permissions.actorName || permissions.canManageDocumentAccess}
                onPreview={() => setPreview(doc)}
                onStage={onStage}
              />
            ))}
          </ul>
        )}
      </div>

      {preview ? <DocumentPreview doc={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}

function DocumentRow({
  doc,
  canManage,
  canRemove,
  onPreview,
  onStage,
}: {
  doc: DocumentDTO;
  canManage: boolean;
  canRemove: boolean;
  onPreview: () => void;
  onStage?: (document: DocumentDTO) => void;
}) {
  const { mutate } = useWorkspace();
  const Icon = fileIcon(doc.mimeType);

  return (
    <li className="flex items-start gap-2 px-3 py-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {doc.kind === "link" && doc.url ? (
          <a
            href={doc.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block truncate text-sm font-medium hover:underline"
          >
            {doc.name}
          </a>
        ) : (
          <button type="button" onClick={onPreview} className="block max-w-full truncate text-left text-sm font-medium hover:underline">
            {doc.name}
          </button>
        )}
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span>{doc.uploaderName || "Unknown"}</span>
          {doc.fileSizeBytes ? <span>· {formatSize(doc.fileSizeBytes)}</span> : null}
          {doc.annotationCount > 0 ? <span>· {doc.annotationCount} annotations</span> : null}
          {doc.accessLevel === "hosts" ? <Chip tone="violet">hosts only</Chip> : null}
          {doc.pinned ? <Pin className="size-3 text-brand-600" aria-hidden="true" /> : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {doc.kind === "upload" && PREVIEWABLE.includes(doc.mimeType) ? (
          <IconButton label="Preview" onClick={onPreview}>
            <Eye className="size-3.5" aria-hidden="true" />
          </IconButton>
        ) : null}
        {onStage && doc.kind === "upload" ? (
          <IconButton label="Present on stage" tone="brand" onClick={() => onStage(doc)}>
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </IconButton>
        ) : null}
        <a
          href={doc.kind === "upload" ? `${doc.url}${doc.url.includes("?") ? "&" : "?"}download=1` : doc.url}
          download={doc.kind === "upload" ? doc.name : undefined}
          target={doc.kind === "link" ? "_blank" : undefined}
          rel={doc.kind === "link" ? "noopener noreferrer" : undefined}
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          title="Download"
        >
          <Paperclip className="size-3.5" aria-hidden="true" />
        </a>
        {canManage ? (
          <IconButton
            label={doc.accessLevel === "hosts" ? "Make available to all participants" : "Restrict to hosts"}
            onClick={() =>
              void mutate({
                type: "document.update",
                docId: doc.id,
                patch: { accessLevel: doc.accessLevel === "hosts" ? "participants" : "hosts" },
              })
            }
          >
            <Chip tone={doc.accessLevel === "hosts" ? "violet" : "neutral"}>{doc.accessLevel === "hosts" ? "hosts" : "all"}</Chip>
          </IconButton>
        ) : null}
        {canRemove ? (
          <IconButton label="Remove" tone="danger" onClick={() => void mutate({ type: "document.remove", docId: doc.id })}>
            <Trash2 className="size-3.5" aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
    </li>
  );
}

function AddLinkForm({ onDone }: { onDone: () => void }) {
  const { state, mutate } = useWorkspace();
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [agendaItemId, setAgendaItemId] = React.useState("");

  async function add() {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return;
    let normalized = trimmedUrl;
    if (!/^https?:\/\//i.test(normalized)) normalized = `https://${normalized}`;
    await mutate({
      type: "document.add",
      kind: "link",
      name: name.trim() || trimmedUrl.replace(/^https?:\/\//, "").slice(0, 80),
      url: normalized,
      agendaItemId: agendaItemId || null,
    });
    onDone();
  }

  return (
    <div className="space-y-2 border-b bg-slate-50/60 px-3 py-3">
      <MiniInput autoFocus value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://link-to-the-material…" />
      <div className="grid grid-cols-2 gap-2">
        <MiniInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Label (optional)" />
        <select
          value={agendaItemId}
          onChange={(event) => setAgendaItemId(event.target.value)}
          className="rounded-md border bg-background px-2 py-1.5 text-sm outline-none"
          aria-label="Link to agenda item"
        >
          <option value="">For the meeting…</option>
          {state.agenda.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title.slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void add()}
          disabled={!url.trim()}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-500 disabled:opacity-50"
        >
          Attach link
        </button>
      </div>
    </div>
  );
}

function DocumentPreview({ doc, onClose }: { doc: DocumentDTO; onClose: () => void }) {
  const { mutate } = useWorkspace();
  const [page, setPage] = React.useState(1);
  const [annotation, setAnnotation] = React.useState("");
  const [annotations, setAnnotations] = React.useState<
    { id: string; page: number; kind: string; authorName: string; text: string }[]
  >([]);
  const meetingId = useWorkspace().state.meeting.id;

  const loadAnnotations = React.useCallback(async () => {
    try {
      const response = await fetch(`/api/meetings/${meetingId}/workspace/documents/${doc.id}/annotations`, { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { ok: boolean; annotations: typeof annotations };
      if (data.ok) setAnnotations(data.annotations);
    } catch {
      // ignore
    }
  }, [meetingId, doc.id]);

  React.useEffect(() => {
    void loadAnnotations();
  }, [loadAnnotations]);

  async function annotate() {
    const trimmed = annotation.trim();
    if (!trimmed) return;
    setAnnotation("");
    await mutate({
      type: "document.annotate",
      docId: doc.id,
      page,
      kind: "comment",
      dataJson: JSON.stringify({ text: trimmed }),
    });
    void loadAnnotations();
  }

  const isImage = doc.mimeType.startsWith("image/");
  const isText = doc.mimeType.startsWith("text/");
  const isPdf = doc.mimeType === "application/pdf";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-label={`Preview ${doc.name}`}>
      <div className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-background shadow-2xl">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
          <FileText className="size-4 text-brand-600" aria-hidden="true" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{doc.name}</h2>
          <a
            href={`${doc.url}${doc.url.includes("?") ? "&" : "?"}download=1`}
            download={doc.name}
            className="rounded-md border px-2 py-1 text-xs font-medium hover:bg-muted"
          >
            Download
          </a>
          <button type="button" onClick={onClose} className="rounded-md border px-2 py-1 text-xs font-medium hover:bg-muted">
            Close
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-auto bg-slate-100 p-3">
            {isImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={doc.url} alt={doc.name} className="mx-auto max-h-full rounded-lg shadow" />
            ) : isPdf ? (
              <iframe src={`${doc.url}#page=${page}`} title={doc.name} className="h-full min-h-[60vh] w-full rounded-lg bg-white shadow" />
            ) : isText ? (
              <iframe src={doc.url} title={doc.name} className="h-full min-h-[60vh] w-full rounded-lg bg-white shadow" />
            ) : (
              <div className="flex h-full min-h-[40vh] flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                <FileText className="size-8" aria-hidden="true" />
                <p>No inline preview for {doc.mimeType || "this file type"}.</p>
                <a href={`${doc.url}?download=1`} download={doc.name} className="font-medium text-brand-700 underline">
                  Download to view
                </a>
              </div>
            )}
          </div>
          <aside className="flex w-64 shrink-0 flex-col border-l">
            <div className="border-b px-3 py-2">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground" htmlFor="annotation-page">
                Page
              </label>
              <input
                id="annotation-page"
                type="number"
                min={1}
                value={page}
                onChange={(event) => setPage(Math.max(1, Number(event.target.value) || 1))}
                className="mt-1 w-full rounded-md border px-2 py-1 text-sm outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 border-b px-3 py-2">
              <MiniInput
                value={annotation}
                onChange={(event) => setAnnotation(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void annotate();
                }}
                placeholder={`Comment on page ${page}…`}
              />
              <IconButton label="Add annotation" tone="brand" onClick={() => void annotate()}>
                <MessageSquarePlus className="size-4" aria-hidden="true" />
              </IconButton>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {annotations.length === 0 ? (
                <p className="px-1 py-2 text-[11px] text-muted-foreground">
                  Annotations are stored beside the document — the original file is never modified.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {annotations.map((entry) => (
                    <li key={entry.id} className="rounded-md bg-muted/60 px-2 py-1.5 text-xs">
                      <p className="leading-snug">{entry.text}</p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">
                        {entry.authorName} · page {entry.page}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
