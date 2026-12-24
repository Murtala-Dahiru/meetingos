"use client";

/**
 * The meeting's whiteboard, drawn with Excalidraw and shared live.
 *
 * Every element carries a version. What changed since the last exchange is
 * sent in small batches; what comes in replaces an element only if it is
 * newer. The server applies the same rule, so everybody ends up with the same
 * drawing whatever order the changes arrive in. Deleting an element is a
 * change like any other.
 */

import * as React from "react";
import "@/components/workspace/whiteboard-assets";
import "@excalidraw/excalidraw/index.css";
import {
  Excalidraw,
  CaptureUpdateAction,
  exportToBlob,
  restoreElements,
  sceneCoordsToViewportCoords,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI, BinaryFileData, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  Camera,
  Check,
  Download,
  LayoutTemplate,
  Loader2,
  MousePointer2,
  Users,
} from "lucide-react";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { templateOptions } from "@/lib/workspace/canvas-templates";
import type { WorkspaceOp } from "@/lib/workspace/protocol";

const CURSOR_COLORS = ["#4f46e5", "#0891b2", "#059669", "#d97706", "#dc2626", "#7c3aed"];

/** Builds an Excalidraw file entry from a stored { fileId, dataUrl } pair. */
function toBinaryFile(fileId: string, dataUrl: string): BinaryFileData {
  return {
    id: fileId as BinaryFileData["id"],
    dataURL: dataUrl as BinaryFileData["dataURL"],
    mimeType: (/^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "image/png") as BinaryFileData["mimeType"],
    created: Date.now(),
  };
}

type Stamp = { version: number; versionNonce: number };
const newer = (a: Stamp, b: Stamp | undefined) => !b || a.version > b.version || (a.version === b.version && a.versionNonce < b.versionNonce);
const stampOf = ({ version, versionNonce }: ExcalidrawElement): Stamp => ({ version, versionNonce });
const BATCH = 60;

export default function CanvasBoard() {
  const { state, mutate, sendCursor, cursors, onCanvasEvent, onCanvasFocus } = useWorkspace();
  const meetingId = state.meeting.id;
  const canEdit = state.permissions.canEditCanvas;

  const apiRef = React.useRef<ExcalidrawImperativeAPI | null>(null);
  const [ready, setReady] = React.useState(false);
  const [initialElements, setInitialElements] = React.useState<ExcalidrawElement[] | null>(null);
  const [initialFiles, setInitialFiles] = React.useState<Record<string, string> | null>(null);
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [confirmTemplate, setConfirmTemplate] = React.useState<string | null>(null);
  const [syncNote, setSyncNote] = React.useState<string | null>(null);
  const [follow, setFollow] = React.useState(false);
  const presenceCount = cursors.size;

  /** The newest version of each element the server has, or gave us. */
  const syncedRef = React.useRef(new Map<string, Stamp>());
  const flushTimerRef = React.useRef<number | null>(null);
  const flushingRef = React.useRef(false);
  const followActorRef = React.useRef<string | null>(null);
  const filesKnownRef = React.useRef(new Set<string>());

  // ----- loading ------------------------------------------------------------

  const loadCanvas = React.useCallback(async () => {
    const response = await fetch(`/api/meetings/${meetingId}/workspace/canvas`, { cache: "no-store" }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok: boolean; elements: ExcalidrawElement[]; files: Record<string, string> } | null;
    if (!data?.ok) return null;
    for (const id of Object.keys(data.files)) filesKnownRef.current.add(id);
    // Templates are written by hand, so missing fields are filled in here.
    return { elements: restoreElements(data.elements, null) as ExcalidrawElement[], files: data.files };
  }, [meetingId]);

  React.useEffect(() => {
    let active = true;
    let timer = 0;
    const start = async () => {
      const loaded = await loadCanvas();
      if (!active) return;
      if (!loaded) {
        timer = window.setTimeout(() => void start(), 3000);
        return;
      }
      for (const element of loaded.elements) syncedRef.current.set(element.id, stampOf(element));
      setInitialElements(loaded.elements);
      setInitialFiles(loaded.files);
    };
    void start();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [loadCanvas]);

  // ----- sending what changed here -------------------------------------------

  const unsent = React.useCallback(() => {
    const elements = apiRef.current?.getSceneElementsIncludingDeleted() ?? [];
    return elements.filter((element) => newer(stampOf(element), syncedRef.current.get(element.id)));
  }, []);

  const flushRef = React.useRef<() => Promise<void>>(async () => undefined);
  const flush = React.useCallback(async () => {
    if (flushTimerRef.current) window.clearTimeout(flushTimerRef.current);
    flushTimerRef.current = null;
    const api = apiRef.current;
    if (!api || flushingRef.current) return;
    const batch = unsent().slice(0, BATCH);
    if (batch.length === 0) return;
    const allFiles = api.getFiles();
    const files = [...new Set(batch.flatMap((element) => (element.type === "image" && element.fileId ? [element.fileId as string] : [])))]
      .filter((fileId) => !filesKnownRef.current.has(fileId) && allFiles[fileId])
      .slice(0, 8)
      .map((fileId) => ({ fileId, dataUrl: allFiles[fileId]!.dataURL as string }));
    flushingRef.current = true;
    const outcome = await mutate(
      { type: "canvas.apply", upserts: batch.map((element) => ({ elementId: element.id, dataJson: JSON.stringify(element) })), files },
      { quiet: true },
    );
    flushingRef.current = false;
    if (outcome.ok) {
      for (const element of batch) if (newer(stampOf(element), syncedRef.current.get(element.id))) syncedRef.current.set(element.id, stampOf(element));
      for (const file of files) filesKnownRef.current.add(file.fileId);
      setSyncNote(null);
    } else {
      setSyncNote(outcome.code === "invalid" || outcome.code === "forbidden" ? outcome.message : "Your last changes aren't saved yet. Trying again.");
    }
    if (unsent().length > 0) flushTimerRef.current = window.setTimeout(() => void flushRef.current(), outcome.ok ? 100 : 4000);
  }, [mutate, unsent]);
  React.useEffect(() => {
    flushRef.current = flush;
  }, [flush]);
  React.useEffect(() => {
    // Closing the board sends what is still waiting.
    return () => {
      if (flushTimerRef.current) void flushRef.current();
    };
  }, []);

  const handleChange = React.useCallback(() => {
    if (!canEdit || flushTimerRef.current || flushingRef.current || unsent().length === 0) return;
    flushTimerRef.current = window.setTimeout(() => void flushRef.current(), 250);
  }, [canEdit, unsent]);

  // ----- taking in what others changed ---------------------------------------

  const takeIn = React.useCallback((incoming: ExcalidrawElement[], files: Record<string, string>, replace = false) => {
    const api = apiRef.current;
    if (!api) return;
    const newFiles = Object.entries(files);
    if (newFiles.length > 0) api.addFiles(newFiles.map(([id, dataUrl]) => toBinaryFile(id, dataUrl)));
    for (const [id] of newFiles) filesKnownRef.current.add(id);
    const scene = new Map<string, ExcalidrawElement>(replace ? [] : api.getSceneElementsIncludingDeleted().map((element) => [element.id, element]));
    for (const element of incoming) {
      if (newer(stampOf(element), syncedRef.current.get(element.id))) syncedRef.current.set(element.id, stampOf(element));
      const here = scene.get(element.id);
      if (!here || newer(stampOf(element), stampOf(here))) scene.set(element.id, element);
    }
    const elements = [...scene.values()].sort((a, b) => ((a.index ?? "") < (b.index ?? "") ? -1 : (a.index ?? "") > (b.index ?? "") ? 1 : 0));
    // Undo takes back your own changes, not other people's.
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
  }, []);

  const reload = React.useCallback(
    async (replace: boolean) => {
      const loaded = await loadCanvas();
      if (!loaded) return;
      if (replace) syncedRef.current = new Map();
      takeIn(loaded.elements, loaded.files, replace);
    },
    [loadCanvas, takeIn],
  );

  React.useEffect(() => {
    return onCanvasEvent((event) => {
      // After a lost connection: read the board again, then send what is ours.
      if (event === "reload") return void reload(false).then(() => flushRef.current());
      if (event.opType === "canvas.template") return void reload(true);
      if (event.opType !== "canvas.apply") return;
      const op = event.op as Extract<WorkspaceOp, { type: "canvas.apply" }>;
      takeIn(
        op.upserts.map((item) => JSON.parse(item.dataJson) as ExcalidrawElement),
        Object.fromEntries(op.files.map((file) => [file.fileId, file.dataUrl])),
      );
    });
  }, [onCanvasEvent, reload, takeIn]);

  // ----- facilitator focus ("bring everyone to frame") ----------------------

  React.useEffect(() => {
    return onCanvasFocus((frameId: string) => {
      const api = apiRef.current;
      if (!api) return;
      const frameElements = api
        .getSceneElements()
        .filter((element) => element.id === frameId || element.frameId === frameId);
      if (frameElements.length > 0) {
        api.scrollToContent(frameElements, { fitToViewport: true, viewportZoomFactor: 0.85, animate: true, duration: 400 });
        setSyncNote("The facilitator brought everyone to a frame.");
        window.setTimeout(() => setSyncNote(null), 3500);
      }
    });
  }, [onCanvasFocus]);

  // ----- follow mode (latest presenter viewport, opt-in, dismissible) ------

  React.useEffect(() => {
    if (!follow) {
      followActorRef.current = null;
      return;
    }
    const latest = [...cursors.entries()].sort((a, b) => b[1].at - a[1].at)[0];
    if (!latest) return;
    const [actorId, cursor] = latest;
    if (followActorRef.current && followActorRef.current !== actorId) return;
    followActorRef.current = actorId;
    const api = apiRef.current;
    if (!api || cursor.scrollX === undefined || cursor.scrollY === undefined || cursor.zoom === undefined) return;
    api.updateScene({
      appState: {
        scrollX: cursor.scrollX,
        scrollY: cursor.scrollY,
        zoom: { value: Math.min(30, Math.max(0.1, cursor.zoom)) as NormalizedZoomValue },
      },
    });
  }, [follow, cursors]);

  // ----- local pointer → presence -------------------------------------------

  const lastPointerRef = React.useRef(0);
  const handlePointerUpdate = React.useCallback(
    (payload: { pointer: { x: number; y: number; tool: string }; button: "down" | "up" }) => {
      const api = apiRef.current;
      if (!api) return;
      const now = Date.now();
      if (now - lastPointerRef.current < 120) return;
      lastPointerRef.current = now;
      const appState = api.getAppState();
      sendCursor({
        x: payload.pointer.x,
        y: payload.pointer.y,
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
        zoom: appState.zoom.value,
      });
    },
    [sendCursor],
  );

  // ----- remote cursor overlay positions ------------------------------------

  const [cursorViewports, setCursorViewports] = React.useState<{ id: string; name: string; x: number; y: number }[]>([]);
  React.useEffect(() => {
    if (cursors.size === 0) return;
    const tick = () => {
      const api = apiRef.current;
      if (!api) return;
      const appState = api.getAppState();
      const entries: { id: string; name: string; x: number; y: number }[] = [];
      for (const [id, cursor] of cursors) {
        const viewport = sceneCoordsToViewportCoords(
          { sceneX: cursor.x, sceneY: cursor.y },
          {
            zoom: appState.zoom,
            offsetLeft: appState.offsetLeft ?? 0,
            offsetTop: appState.offsetTop ?? 0,
            scrollX: appState.scrollX,
            scrollY: appState.scrollY,
          },
        );
        entries.push({ id, name: cursor.name, x: viewport.x, y: viewport.y });
      }
      setCursorViewports(entries);
    };
    const interval = window.setInterval(tick, 120);
    return () => window.clearInterval(interval);
  }, [cursors]);

  // ----- actions -------------------------------------------------------------

  async function exportPng() {
    const api = apiRef.current;
    if (!api) return;
    try {
      const blob = await exportToBlob({
        elements: api.getSceneElements(),
        appState: { ...api.getAppState(), exportBackground: true },
        files: api.getFiles(),
        mimeType: "image/png",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${state.meeting.title.replace(/[^\w\- ]+/g, "_")}-whiteboard.png`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      setSyncNote("The export failed on this browser.");
      window.setTimeout(() => setSyncNote(null), 3000);
    }
  }

  async function applyTemplate(templateId: string) {
    setConfirmTemplate(null);
    setTemplateOpen(false);
    await mutate({
      type: "canvas.template",
      templateId: templateId as "blank",
      confirmReplace: true,
    });
  }

  // ----- render ----------------------------------------------------------------

  if (initialElements === null || initialFiles === null) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Opening the shared canvas…
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* board toolbar */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b bg-surface px-3">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Users className="size-3.5" aria-hidden="true" />
          {presenceCount > 0 ? `${[...cursors.values()].map((cursor) => cursor.name).slice(0, 3).join(", ")} drawing too` : "Shared whiteboard"}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFollow((value) => !value)}
            title="Follow what the others are looking at"
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
              follow ? "border-brand-600 bg-brand-600 text-white" : "bg-background text-muted-foreground hover:bg-surface-strong"
            }`}
          >
            <Camera className="size-3" aria-hidden="true" />
            {follow ? "Following" : "Follow"}
          </button>
          <button
            type="button"
            onClick={() => void mutate({ type: "canvas.snapshot" })}
            className="rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-surface-strong"
            title="Keep the board as it is now"
          >
            Save version
          </button>
          {state.permissions.canUseTemplates ? (
            <button
              type="button"
              aria-expanded={templateOpen}
              onClick={() => setTemplateOpen((open) => !open)}
              className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-surface-strong"
            >
              <LayoutTemplate className="size-3" aria-hidden="true" />
              Templates
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void exportPng()}
            className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-surface-strong"
          >
            <Download className="size-3" aria-hidden="true" />
            Export
          </button>
        </div>
      </div>

      {templateOpen ? (
        <div className="grid grid-cols-2 gap-1.5 border-b bg-surface p-2 sm:grid-cols-3">
          {templateOptions().map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => {
                const hasContent = (apiRef.current?.getSceneElements().length ?? 0) > 0;
                if (hasContent) {
                  setConfirmTemplate(template.id);
                } else {
                  void applyTemplate(template.id);
                }
              }}
              className="rounded-lg border bg-background p-2 text-left transition-colors hover:border-brand-400"
            >
              <p className="text-xs font-semibold">{template.label}</p>
              <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{template.description}</p>
            </button>
          ))}
        </div>
      ) : null}

      {confirmTemplate ? (
        <div role="alert" className="border-b bg-warning-50 px-3 py-2 text-[11px] text-warning-700">
          Replace the board for everyone with{" "}
          <strong>{templateOptions().find((template) => template.id === confirmTemplate)?.label}</strong>? What is on it now is
          saved as a version first.
          <span className="ml-2 inline-flex gap-1.5">
            <button
              type="button"
              onClick={() => void applyTemplate(confirmTemplate)}
              className="rounded bg-ink px-2 py-0.5 font-semibold text-ink-foreground"
            >
              Replace
            </button>
            <button type="button" onClick={() => setConfirmTemplate(null)} className="font-semibold underline">
              Cancel
            </button>
          </span>
        </div>
      ) : null}

      {syncNote ? (
        <p role="status" className="border-b bg-warning-50 px-3 py-1.5 text-[11px] text-warning-700">
          {syncNote}
        </p>
      ) : null}

      <div className="relative min-h-0 flex-1">
        <Excalidraw
          excalidrawAPI={(api) => {
            apiRef.current = api;
            setReady(true);
            if (initialFiles && Object.keys(initialFiles).length > 0) {
              api.addFiles(Object.entries(initialFiles).map(([id, dataUrl]) => toBinaryFile(id, dataUrl)));
            }
          }}
          initialData={{
            elements: initialElements,
            appState: { viewModeEnabled: !canEdit, zoom: { value: 0.7 as NormalizedZoomValue } },
          }}
          onChange={handleChange}
          onPointerUpdate={handlePointerUpdate}
          isCollaborating
          theme="light"
          name={`${state.meeting.title} — whiteboard`}
          UIOptions={{
            canvasActions: {
              loadScene: false,
              saveToActiveFile: false,
              export: false,
              saveAsImage: true,
              clearCanvas: true,
            },
          }}
        />

        {/* remote cursors overlay */}
        <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true">
          {cursorViewports.map((cursor, index) => (
            <div
              key={cursor.id}
              className="absolute transition-transform duration-100"
              style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }}
            >
              <MousePointer2
                className="size-4 drop-shadow"
                style={{ color: CURSOR_COLORS[index % CURSOR_COLORS.length] }}
                fill={CURSOR_COLORS[index % CURSOR_COLORS.length]}
              />
              <span
                className="ml-3.5 -mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white"
                style={{ backgroundColor: CURSOR_COLORS[index % CURSOR_COLORS.length] }}
              >
                {cursor.name}
              </span>
            </div>
          ))}
        </div>

        {ready ? null : (
          <div className="absolute inset-0 flex items-center justify-center bg-background/70 text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
            Preparing the board…
          </div>
        )}
      </div>

      <p className="flex shrink-0 items-center gap-1.5 border-t bg-surface px-3 py-1.5 text-[10px] text-muted-foreground">
        <Check className="size-3 text-emerald-600" aria-hidden="true" />
        Everything on this board belongs to this meeting and stays here after the call — reopen it anytime.
      </p>
    </div>
  );
}
