/** The browser's side of the Communicate API. */

import type { ChatFileView } from "@/lib/communicate/model";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

/** On a bad connection a request can hang forever, and whatever waits for it with it. Then it counts as lost. */
const patience = (path: string, reads: boolean) => (path === "ai" ? 90_000 : reads ? 25_000 : 45_000);

/** `code: "network"` means the request never got an answer: it may be repeated. */
export async function api<T = null>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<ApiResult<T>> {
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), patience(path, method === "GET"));
  const cancel = () => stop.abort();
  if (options.signal?.aborted) cancel();
  options.signal?.addEventListener("abort", cancel, { once: true });
  const lost = () => ({ ok: false as const, code: options.signal?.aborted ? "aborted" : "network", message: "You're offline, or the server can't be reached." });
  try {
    const response = await fetch(`/api/communicate/${path}`, {
      method,
      ...(options.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) }),
      cache: "no-store",
      signal: stop.signal,
    });
    const answer = (await response.json().catch(() => null)) as ApiResult<T> | null;
    if (answer && typeof answer.ok === "boolean") return answer;
    if (stop.signal.aborted) return lost();
    // A proxy in between answered instead of us.
    return { ok: false, code: response.status >= 500 ? "network" : "server-error", message: "The server didn't answer as expected. Try again." };
  } catch {
    return lost();
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

export const fileUrl = (id: string, download = false) => `/api/communicate/files/${id}${download ? "?download=1" : ""}`;

export interface UploadOptions {
  purpose?: "file" | "voice" | "image";
  durationMs?: number;
  waveform?: number[];
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** Width and height, so the message keeps its place while the picture loads. */
async function pictureSize(file: Blob): Promise<{ width: number; height: number } | null> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap === "undefined") return null;
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/** Asks for permission, sends the bytes straight to storage, and has the server check what arrived. */
export async function uploadFile(conversationId: string, file: Blob, name: string, options: UploadOptions = {}): Promise<ApiResult<ChatFileView>> {
  const size = await pictureSize(file);
  const permit = await api<{ fileId: string; uploadUrl: string; contentType: string }>("files", {
    body: { conversationId, fileName: name, sizeBytes: file.size, purpose: options.purpose ?? "file", ...size, durationMs: options.durationMs, waveform: options.waveform },
    signal: options.signal,
  });
  if (!permit.ok) return permit;
  const sent = await put(permit.data.uploadUrl, file, permit.data.contentType, options);
  if (sent !== "ok") {
    void api(`files/${permit.data.fileId}?draft=1`, { method: "DELETE" });
    return sent === "aborted" ? { ok: false, code: "aborted", message: "Upload cancelled." } : { ok: false, code: "network", message: `${name} couldn't be uploaded. Check your connection and try again.` };
  }
  return api<ChatFileView>(`files/${permit.data.fileId}`, { method: "POST" });
}

/** XMLHttpRequest, because fetch can't report how far an upload is. */
export function put(url: string, file: Blob, contentType: string, { onProgress, signal }: UploadOptions): Promise<"ok" | "failed" | "aborted"> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve("aborted");
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("Content-Type", contentType);
    request.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded / event.total);
    request.onload = () => resolve(request.status >= 200 && request.status < 300 ? "ok" : "failed");
    request.onerror = () => resolve("failed");
    request.onabort = () => resolve("aborted");
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}

const PHOTO_SIZE = 384;

/** Cuts the middle square out of a picture, makes it small, and sends only that. */
export async function uploadPhoto(file: Blob): Promise<ApiResult<{ photo: string }>> {
  let square: Blob | null = null;
  try {
    const bitmap = await createImageBitmap(file);
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(PHOTO_SIZE, side);
    const context = canvas.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    // JPEG has no see-through parts.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    square = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  } catch {
    // Not a picture.
  }
  if (!square) return { ok: false, code: "invalid", message: "This file can't be used as a picture. Choose a PNG, JPEG or WebP image." };
  try {
    const response = await fetch("/api/communicate/photo", { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: square });
    return (await response.json()) as ApiResult<{ photo: string }>;
  } catch {
    return { ok: false, code: "network", message: "The picture couldn't be sent. Check your connection and try again." };
  }
}
