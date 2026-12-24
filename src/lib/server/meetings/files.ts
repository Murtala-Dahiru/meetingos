import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat, unlink } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { ensurePrivateBucket } from "@/lib/server/private-bucket";
import { createAdminSupabase } from "@/lib/server/supabase";

/**
 * Files that belong to a meeting. They live in a private Supabase bucket and
 * are only ever read through a route that checked the reader first.
 *
 * A project's plan limits the size of one object (50 MB on the free plan), so
 * a file is stored in parts. Its name says how: <uuid>-<bytes>-<part bytes>.
 * Names without sizes are files that earlier versions kept on this server's
 * disk; they stay readable where they are. Names are made here; a stored or
 * supplied name is never used as a path without this check.
 */

export type FileArea = "recordings" | "meeting-documents";

const PART_BYTES = 40 * 1024 * 1024;
const NAME = /^[A-Za-z0-9_-]{1,80}(\.[a-z0-9]{1,8})?$/;

/** Where the parts are kept. Tests put them in memory. */
export interface PartStore {
  put(key: string, part: Blob): Promise<void>;
  /** Bytes `start` to `end`, both included. */
  read(key: string, start: number, end: number, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>>;
  remove(keys: string[]): Promise<void>;
}

const BUCKET = process.env.MEETING_FILES_BUCKET || "meeting-files";
const supabaseParts: PartStore = {
  async put(key, part) {
    await ensurePrivateBucket(BUCKET);
    const { error } = await createAdminSupabase().storage.from(BUCKET).upload(key, part, { contentType: "application/octet-stream", upsert: false });
    if (error) throw error;
  },
  async read(key, start, end, signal) {
    const { data, error } = await createAdminSupabase().storage.from(BUCKET).createSignedUrl(key, 60);
    if (error) throw error;
    const response = await fetch(data.signedUrl, { headers: { Range: `bytes=${start}-${end}` }, signal, cache: "no-store" });
    // A full answer is only right when the whole part was asked for.
    const length = Number(response.headers.get("content-length") ?? Number.NaN);
    if (!response.ok || !response.body || (response.status !== 206 && length !== end - start + 1)) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Storage answered ${response.status}`);
    }
    return response.body;
  },
  async remove(keys) {
    const { error } = await createAdminSupabase().storage.from(BUCKET).remove(keys);
    if (error) throw error;
  },
};
let parts: PartStore = supabaseParts;
export function setPartStore(next: PartStore | null): void {
  parts = next ?? supabaseParts;
}

/** What a name says about a file in the bucket; null for one on disk. */
function layoutOf(area: FileArea, name: string): { bytes: number; partBytes: number; keys: string[] } | null {
  const match = /^[0-9a-f-]{36}-(\d{1,12})-(\d{1,12})\.[a-z0-9]{1,8}$/.exec(name);
  if (!match) return null;
  const [bytes, partBytes] = [Number(match[1]), Number(match[2])];
  if (partBytes < 1 || bytes / partBytes > 1000) return null;
  return { bytes, partBytes, keys: Array.from({ length: Math.ceil(bytes / partBytes) }, (_, index) => `${area}/${name}/${index + 1}`) };
}

/** Where an earlier version kept this file on disk, or null if it isn't a name of ours. */
export function storedPath(area: FileArea, name: string | null): string | null {
  return name && NAME.test(name) ? path.join(process.cwd(), "storage", area, name) : null;
}

/** Stores a file. Nothing is left behind if it fails. */
export async function saveFile(area: FileArea, file: Blob, extension: string, partBytes = PART_BYTES): Promise<{ name: string; bytes: number }> {
  const name = `${randomUUID()}-${file.size}-${partBytes}.${extension}`;
  const { keys } = layoutOf(area, name)!;
  const done: string[] = [];
  try {
    for (const [index, key] of keys.entries()) {
      await parts.put(key, file.slice(index * partBytes, (index + 1) * partBytes));
      done.push(key);
    }
    return { name, bytes: file.size };
  } catch (error) {
    if (done.length > 0) await parts.remove(done).catch(() => undefined);
    throw error;
  }
}

/** The entry is gone already, so a failure is logged instead of thrown. */
export async function deleteFile(area: FileArea, name: string | null): Promise<void> {
  const target = storedPath(area, name);
  if (!name || !target) return;
  const layout = layoutOf(area, name);
  if (!layout) return void (await unlink(target).catch(() => undefined));
  await parts.remove(layout.keys).catch((error) => console.error("[files] a stored file could not be removed", area, error instanceof Error ? error.message : "unknown"));
}

export interface OpenFile {
  bytes: number;
  stream(start: number, end: number): ReadableStream<Uint8Array>;
}

/** Opens a stored file wherever it is; null if there is none. */
export async function openFile(area: FileArea, name: string | null, signal?: AbortSignal): Promise<OpenFile | null> {
  const target = storedPath(area, name);
  if (!name || !target) return null;
  const layout = layoutOf(area, name);
  if (!layout) {
    const info = await stat(target).catch(() => null);
    return info && { bytes: info.size, stream: (start, end) => Readable.toWeb(createReadStream(target, { start, end })) as unknown as ReadableStream<Uint8Array> };
  }
  const { bytes, partBytes, keys } = layout;
  async function* chunks(start: number, end: number) {
    for (let index = Math.floor(start / partBytes); index * partBytes <= end; index += 1) {
      const offset = index * partBytes;
      const reader = (await parts.read(keys[index]!, Math.max(start - offset, 0), Math.min(end - offset, partBytes - 1), signal)).getReader();
      try {
        for (let next = await reader.read(); !next.done; next = await reader.read()) yield next.value;
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    }
  }
  return {
    bytes,
    stream(start, end) {
      const source = chunks(start, end);
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          const { done, value } = await source.next();
          if (done) controller.close();
          else controller.enqueue(value);
        },
        async cancel() {
          await source.return(undefined);
        },
      });
    },
  };
}

const headerName = (name: string) =>
  `filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

/** Serves a stored file, with byte ranges so audio and video can seek. */
export async function serveFile(
  request: Request,
  area: FileArea,
  stored: string | null,
  options: { mimeType: string; fileName: string; inline: boolean },
): Promise<Response> {
  const file = await openFile(area, stored, request.signal);
  if (!file) return Response.json({ ok: false, code: "not-found", message: "The file is missing." }, { status: 404 });
  const headers = new Headers({
    "Content-Type": options.mimeType,
    "Content-Disposition": `${options.inline ? "inline" : "attachment"}; ${headerName(options.fileName)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    // Whatever is in the file, it can't run in our origin.
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'",
    "Accept-Ranges": "bytes",
  });
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let start = 0;
  let end = file.bytes - 1;
  if (match && (match[1] || match[2])) {
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else start = Math.max(0, file.bytes - Number(match[2]));
    if (start > end) {
      headers.set("Content-Range", `bytes */${file.bytes}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${file.bytes}`);
  }
  headers.set("Content-Length", String(file.bytes === 0 ? 0 : end - start + 1));
  const body = file.bytes === 0 ? null : file.stream(start, end);
  return new Response(body, { status: headers.has("Content-Range") ? 206 : 200, headers });
}

/* ─── What may be attached to a meeting ───────────────────────────────────── */

export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

const startsWith = (...bytes: number[]) => (head: Uint8Array) => bytes.every((byte, index) => head[index] === byte);
const zip = startsWith(0x50, 0x4b, 0x03, 0x04);
/** Old Office files. */
const ole = startsWith(0xd0, 0xcf, 0x11, 0xe0);
const text = (head: Uint8Array) => !head.includes(0);
const office = "application/vnd.openxmlformats-officedocument";

const DOCUMENT_TYPES: Record<string, { mimeType: string; matches: (head: Uint8Array) => boolean }> = {
  pdf: { mimeType: "application/pdf", matches: startsWith(0x25, 0x50, 0x44, 0x46) },
  png: { mimeType: "image/png", matches: startsWith(0x89, 0x50, 0x4e, 0x47) },
  jpg: { mimeType: "image/jpeg", matches: startsWith(0xff, 0xd8, 0xff) },
  jpeg: { mimeType: "image/jpeg", matches: startsWith(0xff, 0xd8, 0xff) },
  gif: { mimeType: "image/gif", matches: startsWith(0x47, 0x49, 0x46, 0x38) },
  webp: { mimeType: "image/webp", matches: (head) => startsWith(0x52, 0x49, 0x46, 0x46)(head) && startsWith(0x57, 0x45, 0x42, 0x50)(head.slice(8)) },
  docx: { mimeType: `${office}.wordprocessingml.document`, matches: zip },
  xlsx: { mimeType: `${office}.spreadsheetml.sheet`, matches: zip },
  pptx: { mimeType: `${office}.presentationml.presentation`, matches: zip },
  doc: { mimeType: "application/msword", matches: ole },
  xls: { mimeType: "application/vnd.ms-excel", matches: ole },
  ppt: { mimeType: "application/vnd.ms-powerpoint", matches: ole },
  txt: { mimeType: "text/plain; charset=utf-8", matches: text },
  md: { mimeType: "text/plain; charset=utf-8", matches: text },
  csv: { mimeType: "text/csv; charset=utf-8", matches: text },
};

export const DOCUMENT_EXTENSIONS = Object.keys(DOCUMENT_TYPES);

/**
 * Decides a file's type from its name and its first bytes. The type the
 * browser claims is ignored, and anything that could run as a page (HTML,
 * SVG) is not on the list.
 */
export function documentType(fileName: string, head: Uint8Array): { extension: string; mimeType: string } | null {
  const extension = /\.([A-Za-z0-9]{1,5})$/.exec(fileName)?.[1]?.toLowerCase();
  const type = extension && Object.hasOwn(DOCUMENT_TYPES, extension) ? DOCUMENT_TYPES[extension] : undefined;
  return extension && type?.matches(head) ? { extension, mimeType: type.mimeType } : null;
}

/** Only types a browser shows without interpreting them as a page. */
export const canPreview = (mimeType: string) =>
  mimeType === "application/pdf" || /^image\/(png|jpeg|gif|webp)$/.test(mimeType) || mimeType.startsWith("text/plain") || mimeType.startsWith("text/csv");

/** A file name as shown to people: no path, no control characters. */
export const cleanFileName = (name: string) =>
  (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 200) || "Document";
