/**
 * What somebody has begun to write, per conversation and thread. It lives
 * outside the screen: changing the conversation, the module or reloading the
 * page takes nothing away, and an upload goes on meanwhile.
 *
 * Kept on this device, under the person's id, until it is sent or they sign out.
 */

import { onSignOut } from "@/lib/communicate/before-sign-out";
import { api, uploadFile } from "@/lib/communicate/client";
import { MAX_FILES_PER_MESSAGE, type ChatFileView, type QuoteView } from "@/lib/communicate/model";
import { Store } from "@/lib/communicate/store";
import type { VoiceClip } from "@/lib/communicate/use-voice-recorder";

export interface Draft {
  text: string;
  picked: { id: string; name: string }[];
  replyTo: QuoteView | null;
  alsoInMain: boolean;
}
export interface Upload {
  key: string;
  name: string;
  size: number;
  progress: number;
  file?: ChatFileView;
  problem?: string;
  /** Missing after a reload: then only the uploaded copy is left. */
  source?: File;
  abort: AbortController;
}
interface Kept extends Draft {
  files: ChatFileView[];
  at: number;
}

const PREFIX = "meetingos.chat.draft:";
/** Where drafts were before they belonged to a person. */
const OLD_PREFIX = "meetingos.chat.draft.";
/** The server clears files nobody sent after a day. */
const FILES_MS = 23 * 3_600_000;
const NOTHING: Draft = { text: "", picked: [], replyTo: null, alsoInMain: false };

const read = (name: string): Kept | null => {
  try {
    const kept = JSON.parse(localStorage.getItem(name) ?? "null") as Partial<Kept> | null;
    return kept && typeof kept.text === "string" ? { ...NOTHING, files: [], at: 0, ...kept } : null;
  } catch {
    return null;
  }
};
function readOld(key: string): Partial<Draft> | null {
  try {
    const old = sessionStorage.getItem(OLD_PREFIX + key);
    sessionStorage.removeItem(OLD_PREFIX + key);
    return old ? (JSON.parse(old) as Partial<Draft>) : null;
  } catch {
    return null;
  }
}

const drafted = new Set<() => void>();
export const watchDrafts = (listener: () => void) => {
  drafted.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    drafted.delete(listener);
    window.removeEventListener("storage", listener);
  };
};
export const hasDraft = (owner: string, key: string): boolean => {
  try {
    return localStorage.getItem(`${PREFIX}${owner}:${key}`) !== null;
  } catch {
    return false;
  }
};

export class DraftPlace extends Store<{ draft: Draft; uploads: Upload[] }> {
  /** Recorded, not sent. Only as long as the page: sound is too big to put away. */
  clip: VoiceClip | null = null;
  #release: (() => void) | null = null;
  readonly #name: string;
  readonly #conversationId: string;
  #kept: boolean;

  constructor(owner: string, conversationId: string, key: string) {
    const name = `${PREFIX}${owner}:${key}`;
    const kept = read(name);
    const { files, at, ...draft }: Kept = kept ?? { ...NOTHING, files: [], at: 0, ...readOld(key) };
    super({ draft, uploads: Date.now() - at < FILES_MS ? files.map((file) => ({ key: file.id, name: file.name, size: file.sizeBytes, progress: 1, file, abort: new AbortController() })) : [] });
    this.#name = name;
    this.#conversationId = conversationId;
    this.#kept = kept !== null;
  }

  readonly setClip = (clip: VoiceClip | null): void => {
    if (this.clip && this.clip !== clip) URL.revokeObjectURL(this.clip.url);
    this.clip = clip;
    this.#release?.();
    this.#release = clip ? guardLeaving() : null;
  };

  #write(): void {
    const { draft, uploads } = this.get();
    const files = uploads.flatMap((item) => (item.file ? [item.file] : []));
    const something = draft.text.trim() !== "" || files.length > 0 || draft.replyTo !== null;
    try {
      if (something) localStorage.setItem(this.#name, JSON.stringify({ ...draft, files, at: Date.now() } satisfies Kept));
      else localStorage.removeItem(this.#name);
    } catch {
      // Then it lives as long as this page.
    }
    if (something !== this.#kept) {
      this.#kept = something;
      for (const listener of [...drafted]) listener();
    }
  }

  /** Written in another tab, while nobody writes here. */
  reload(): void {
    const kept = read(this.#name);
    if (this.get().uploads.some((item) => !item.file)) return;
    const { files, at, ...draft } = kept ?? { ...NOTHING, files: [], at: 0 };
    void at;
    this.set({ draft, uploads: files.map((file) => this.get().uploads.find((item) => item.file?.id === file.id) ?? { key: file.id, name: file.name, size: file.sizeBytes, progress: 1, file, abort: new AbortController() }) });
    this.#kept = kept !== null;
  }

  change(patch: Partial<Draft>): void {
    this.set({ draft: { ...this.get().draft, ...patch } });
    this.#write();
  }

  /** Empties it after sending; the files belong to the message now. */
  clear(): void {
    this.set({ draft: NOTHING, uploads: [] });
    this.#write();
  }

  #patch(key: string, change: Partial<Upload>): void {
    this.set({ uploads: this.get().uploads.map((item) => (item.key === key ? { ...item, ...change } : item)) });
  }

  async #upload(item: Upload): Promise<void> {
    if (!item.source) return;
    const done = guardLeaving();
    const result = await uploadFile(this.#conversationId, item.source, item.name, { signal: item.abort.signal, onProgress: (progress) => this.#patch(item.key, { progress }) });
    done();
    if (result.ok && this.get().uploads.some((entry) => entry.key === item.key)) {
      this.#patch(item.key, { file: result.data, progress: 1 });
      this.#write();
    } else if (!result.ok && result.code !== "aborted") this.#patch(item.key, { problem: result.message });
  }

  /** How many didn't fit. */
  addFiles(files: File[]): number {
    const room = Math.max(0, MAX_FILES_PER_MESSAGE - this.get().uploads.length);
    const added = files.slice(0, room).map((source): Upload => ({ key: crypto.randomUUID(), name: source.name || "image.png", size: source.size, progress: 0, source, abort: new AbortController() }));
    this.set({ uploads: [...this.get().uploads, ...added] });
    for (const item of added) void this.#upload(item);
    return files.length - added.length;
  }

  retry(key: string): void {
    this.#patch(key, { problem: undefined, progress: 0 });
    const item = this.get().uploads.find((entry) => entry.key === key);
    if (item) void this.#upload(item);
  }

  removeUpload(key: string): void {
    const item = this.get().uploads.find((entry) => entry.key === key);
    if (!item) return;
    item.abort.abort();
    this.set({ uploads: this.get().uploads.filter((entry) => entry.key !== key) });
    this.#write();
    if (item.file) void api(`files/${item.file.id}?draft=1`, { method: "DELETE" });
  }

  owns(name: string | null): boolean {
    return name === this.#name;
  }
}

const places = new Map<string, DraftPlace>();

export function draftPlace(owner: string, conversationId: string, key: string): DraftPlace {
  listen();
  const id = `${owner}:${key}`;
  let place = places.get(id);
  if (!place) places.set(id, (place = new DraftPlace(owner, conversationId, key)));
  return place;
}

let listening = false;
function listen(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("storage", (event) => {
    if (document.hasFocus()) return;
    for (const place of places.values()) if (place.owns(event.key)) place.reload();
  });
  onSignOut(forgetDrafts);
}

/** On a shared computer the next person must not find them. */
export function forgetDrafts(): void {
  for (const place of places.values()) {
    place.setClip(null);
    for (const item of place.get().uploads) if (!item.file) item.abort.abort();
  }
  places.clear();
  for (const [store, prefixes] of [[localStorage, [PREFIX]], [sessionStorage, [OLD_PREFIX, "meetingos.chat.unsent."]]] as const) {
    try {
      for (const name of Object.keys(store)) if (prefixes.some((prefix) => name.startsWith(prefix))) store.removeItem(name);
    } catch {
      // Nothing was kept, either.
    }
  }
}

/* ── Leaving in the middle of something ─────────────────────────────────── */

let busy = 0;
const ask = (event: BeforeUnloadEvent) => event.preventDefault();

/** While an upload or a recording runs, closing the page asks first. Call the answer when it is over. */
export function guardLeaving(): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (busy++ === 0) window.addEventListener("beforeunload", ask);
  let over = false;
  return () => {
    if (over) return;
    over = true;
    if (--busy === 0) window.removeEventListener("beforeunload", ask);
  };
}
