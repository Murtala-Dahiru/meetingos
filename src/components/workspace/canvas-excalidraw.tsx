"use client";

/**
 * The shared meeting canvas — the digital executive whiteboard.
 *
 * Engine: Excalidraw 0.18 (battle-tested drawing infrastructure — select,
 * pan, zoom, freehand, text, sticky notes, shapes, arrows, connectors,
 * images, frames, grouping, locking, undo/redo, copy/paste, export).
 *
 * Multiplayer sync on top of the workspace protocol:
 * - local edits are diffed against the last-synced element state and flushed
 *   as `canvas.apply` op batches (upserts + removals + image binaries);
 * - remote ops are applied element-by-element via version-guarded scene
 *   merges — two people editing different objects never conflict;
 * - participant cursors render as an overlay above the canvas;
 * - templates seed the board (snapshot taken first — nothing is silently
 *   overwritten); every element persists to the canonical meeting.
 */

import * as React from "react";
import "@excalidraw/excalidraw/index.css";
import {
  Excalidraw,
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
import type { WorkspaceOpEvent } from "@/lib/workspace/protocol";

const CURSOR_COLORS = ["#4f46e5", "#0891b2", "#059669", "#d97706", "#dc2626", "#7c3aed"];

/** Builds an Excalidraw file entry from a stored { fileId, dataUrl } pair. */
function toBinaryFile(fileId: string, dataUrl: string): BinaryFileData {
  return {
    id: fileId as BinaryFileData["id"],
    dataURL: dataUrl as BinaryFileData["dataURL"],
    mimeType: (dataUrl.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png") as BinaryFileData["mimeType"],
    created: Date.now(),
  };
}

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
  const [presenceCount, setPresenceCount] = React.useState(0);

  // elementId → dataJson of the last state we sent or received
  const lastSyncedRef = React.useRef(new Map<string, string>());
  const pendingUpsertsRef = React.useRef(new Map<string, string>());
  const pendingRemovesRef = React.useRef(new Set<string>());
  const applyingRemoteRef = React.useRef(false);
  const flushTimerRef = React.useRef<number | null>(null);
  const followActorRef = React.useRef<string | null>(null);
  const filesKnownRef = React.useRef(new Set<string>());

  // ----- initial load ------------------------------------------------------

  const loadCanvas = React.useCallback(async () => {
    try {
      const response = await fetch(`/api/meetings/${meetingId}/workspace/canvas`, { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as {
        ok: boolean;
        elements: { elementId: string; data: unknown }[];
        files: Record<string, string>;
      };
      if (!data.ok) return;
      const restored = restoreElements(
        data.elements.map((entry) => entry.data as ExcalidrawElement),
        null,
      );
      const elements = (restored ?? []).filter((element) => !element.isDeleted);
      lastSyncedRef.current = new Map(
        data.elements.map((entry) => [entry.elementId, JSON.stringify(entry.data)] as [string, string]),
      );
      filesKnownRef.current = new Set(Object.keys(data.files ?? {}));
      return { elements, files: data.files ?? {} };
    } catch {
      return undefined;
    }
  }, [meetingId]);

  React.useEffect(() => {
    let active = true;
    void (async () => {
      const loaded = await loadCanvas();
      if (!active) return;
      setInitialElements(loaded?.elements ?? []);
      setInitialFiles(loaded?.files ?? {});
    })();
    return () => {
      active = false;
    };
  }, [loadCanvas]);

  // ----- outgoing sync (diff → batched ops) ---------------------------------

  const flush = React.useCallback(async () => {
    flushTimerRef.current = null;
    const api = apiRef.current;
    if (!api) return;
    const pending = pendingUpsertsRef.current;
    const removes = pendingRemovesRef.current;
    if (pending.size === 0 && removes.size === 0) return;

    const upserts = [...pending.entries()].slice(0, 60).map(([elementId, dataJson]) => ({ elementId, dataJson }));
    const removedElementIds = [...removes].slice(0, 150);
    // Ship image binaries the server hasn't seen yet with this batch.
    const files: { fileId: string; dataUrl: string }[] = [];
    const currentFiles = api.getFiles();
    for (const upsert of upserts) {
      const match = /"fileId":"([^"]+)"/.exec(upsert.dataJson);
      const fileId = match?.[1];
      if (fileId && !filesKnownRef.current.has(fileId) && !files.some((file) => file.fileId === fileId)) {
        const binary = currentFiles[fileId];
        if (binary?.dataURL) {
          files.push({ fileId, dataUrl: binary.dataURL });
          filesKnownRef.current.add(fileId);
        }
      }
    }

    const outcome = await mutate({
      type: "canvas.apply",
      upserts,
      removedElementIds,
      files,
    });
    if (outcome.ok) {
      for (const upsert of upserts) {
        // Only clear if the pending entry is still the one we sent.
        if (pending.get(upsert.elementId) === upsert.dataJson) pending.delete(upsert.elementId);
      }
      for (const id of removedElementIds) removes.delete(id);
      setSyncNote(null);
    } else {
      setSyncNote("Canvas changes couldn't be saved — retrying with your next edit.");
    }
    // If more edits queued while flushing, keep going.
    if (pending.size > 0 || removes.size > 0) {
      if (flushTimerRef.current === null) {
        flushTimerRef.current = window.setTimeout(() => void flush(), 350);
      }
    }
  }, [mutate]);

  const scheduleFlush = React.useCallback(() => {
    if (flushTimerRef.current !== null) return;
    flushTimerRef.current = window.setTimeout(() => void flush(), 300);
  }, [flush]);

  const handleChange = React.useCallback(
    (elements: readonly ExcalidrawElement[]) => {
      if (applyingRemoteRef.current) return;
      const currentIds = new Set<string>();
      for (const element of elements) {
        if (element.isDeleted) continue;
        currentIds.add(element.id);
        const dataJson = JSON.stringify(element);
        if (lastSyncedRef.current.get(element.id) !== dataJson) {
          pendingUpsertsRef.current.set(element.id, dataJson);
        }
      }
      // Deletions: known elements that vanished from the scene.
      for (const id of lastSyncedRef.current.keys()) {
        if (!currentIds.has(id)) {
          pendingRemovesRef.current.add(id);
          lastSyncedRef.current.delete(id);
        }
      }
      scheduleFlush();
    },
    [scheduleFlush],
  );

  // ----- incoming sync (remote ops → scene merge) ---------------------------

  React.useEffect(() => {
    return onCanvasEvent((event: WorkspaceOpEvent) => {
      const api = apiRef.current;
      if (!api) return;
      const result = (event.result ?? {}) as Record<string, unknown>;
      if (event.opType === "canvas.apply") {
        applyingRemoteRef.current = true;
        try {
          const upserts = (result.upserts as { elementId: string; dataJson: string }[]) ?? [];
          const removedIds = (result.removedElementIds as string[]) ?? [];
          const files = (result.files as { fileId: string; dataUrl: string }[]) ?? [];
          if (files.length > 0) {
            api.addFiles(files.map((file) => toBinaryFile(file.fileId, file.dataUrl)));
            for (const file of files) filesKnownRef.current.add(file.fileId);
          }
          const byId = new Map<string, ExcalidrawElement>();
          for (const element of api.getSceneElements()) {
            if (!element.isDeleted) byId.set(element.id, element);
          }
          let changed = false;
          for (const upsert of upserts) {
            const parsed = JSON.parse(upsert.dataJson) as ExcalidrawElement;
            if (parsed.isDeleted) {
              if (byId.delete(parsed.id)) changed = true;
            } else {
              byId.set(parsed.id, parsed);
              changed = true;
            }
            lastSyncedRef.current.set(upsert.elementId, upsert.dataJson);
            pendingUpsertsRef.current.delete(upsert.elementId);
          }
          for (const id of removedIds) {
            if (byId.delete(id)) changed = true;
            lastSyncedRef.current.delete(id);
            pendingRemovesRef.current.delete(id);
          }
          if (changed) {
            api.updateScene({ elements: [...byId.values()] });
          }
        } finally {
          applyingRemoteRef.current = false;
        }
      } else if (event.opType === "canvas.template" || event.opType === "canvas.snapshot") {
        // Full reload — the board was replaced or snapshotted elsewhere.
        void (async () => {
          const loaded = await loadCanvas();
          if (!loaded || !apiRef.current) return;
          applyingRemoteRef.current = true;
          try {
            apiRef.current.addFiles(Object.entries(loaded.files).map(([id, dataUrl]) => toBinaryFile(id, dataUrl)));
            apiRef.current.updateScene({ elements: loaded.elements });
          } finally {
            applyingRemoteRef.current = false;
          }
        })();
      }
    });
  }, [onCanvasEvent, loadCanvas]);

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
    applyingRemoteRef.current = true;
    try {
      api.updateScene({
        appState: {
          scrollX: cursor.scrollX,
          scrollY: cursor.scrollY,
          zoom: { value: Math.min(30, Math.max(0.1, cursor.zoom)) as NormalizedZoomValue },
        },
      });
    } finally {
      applyingRemoteRef.current = false;
    }
  }, [follow, cursors]);

  React.useEffect(() => {
    setPresenceCount(cursors.size);
  }, [cursors]);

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
    if (cursors.size === 0) {
      setCursorViewports([]);
      return;
    }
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
    tick();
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
    const outcome = await mutate({
      type: "canvas.template",
      templateId: templateId as "blank",
      confirmReplace: true,
    });
    if (outcome.ok) {
      applyingRemoteRef.current = true;
      try {
        const loaded = await loadCanvas();
        if (loaded && apiRef.current) {
          apiRef.current.addFiles(Object.entries(loaded.files).map(([id, dataUrl]) => toBinaryFile(id, dataUrl)));
          apiRef.current.updateScene({ elements: loaded.elements });
        }
      } finally {
        applyingRemoteRef.current = false;
      }
    }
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
      <div className="flex h-11 shrink-0 items-center gap-2 border-b bg-slate-50 px-3">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Users className="size-3.5" aria-hidden="true" />
          {presenceCount > 0 ? `${presenceCount} on the board` : "Shared whiteboard"}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFollow((value) => !value)}
            title="Follow the latest presenter viewport — you can stop anytime"
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
              follow ? "border-brand-600 bg-brand-600 text-white" : "bg-background text-muted-foreground hover:bg-muted"
            }`}
          >
            <Camera className="size-3" aria-hidden="true" />
            {follow ? "Following" : "Follow"}
          </button>
          <button
            type="button"
            onClick={() => void mutate({ type: "canvas.snapshot" })}
            className="rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
            title="Save a version snapshot for recovery"
          >
            Save version
          </button>
          <button
            type="button"
            onClick={() => setTemplateOpen((open) => !open)}
            className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
          >
            <LayoutTemplate className="size-3" aria-hidden="true" />
            Templates
          </button>
          <button
            type="button"
            onClick={() => void exportPng()}
            className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
          >
            <Download className="size-3" aria-hidden="true" />
            Export
          </button>
        </div>
      </div>

      {templateOpen ? (
        <div className="grid grid-cols-2 gap-1.5 border-b bg-slate-50 p-2 sm:grid-cols-3">
          {templateOptions().map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => {
                const hasContent = (apiRef.current?.getSceneElements().length ?? 0) > 0 && template.id !== "blank";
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
        <div className="border-b bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
          Replace the current board with the{" "}
          <strong>{templateOptions().find((template) => template.id === confirmTemplate)?.label}</strong> template? The
          current board is snapshotted first (nothing is lost).
          <span className="ml-2 inline-flex gap-1.5">
            <button
              type="button"
              onClick={() => void applyTemplate(confirmTemplate)}
              className="rounded bg-amber-600 px-2 py-0.5 font-semibold text-white"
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
        <p role="status" className="border-b bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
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
          onChange={(elements) => handleChange(elements)}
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

      <p className="flex shrink-0 items-center gap-1.5 border-t bg-slate-50 px-3 py-1.5 text-[10px] text-muted-foreground">
        <Check className="size-3 text-emerald-600" aria-hidden="true" />
        Everything on this board belongs to this meeting and stays here after the call — reopen it anytime.
      </p>
    </div>
  );
}
