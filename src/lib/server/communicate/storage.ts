import { ensurePrivateBucket } from "@/lib/server/private-bucket";
import { createAdminSupabase } from "@/lib/server/supabase";

/**
 * Where files are kept: a private Supabase bucket. Nothing in it has a public
 * address. The browser uploads straight to it with a permit for one new
 * object, and downloads with a link our server hands out after checking,
 * valid for a minute.
 */

export interface ChatStorage {
  /** A permit to create one object. It can't replace one that exists. */
  permitUpload(key: string): Promise<string>;
  /** Small things the server has in its hands already. */
  put(key: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  /** Size, type and first bytes of what arrived; null if nothing did. */
  inspect(key: string): Promise<{ size: number; mimeType: string; head: Uint8Array } | null>;
  read(key: string): Promise<Buffer>;
  /** `downloadAs` makes the browser save it under that name. */
  link(key: string, seconds: number, downloadAs?: string): Promise<string>;
  copy(from: string, to: string): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

const BUCKET = process.env.CHAT_FILES_BUCKET || "chat-files";
const HEAD_BYTES = 4096;

const bucket = () => ensurePrivateBucket(BUCKET);

const supabaseStorage: ChatStorage = {
  async permitUpload(key) {
    await bucket();
    const { data, error } = await createAdminSupabase().storage.from(BUCKET).createSignedUploadUrl(key);
    if (error) throw error;
    return data.signedUrl;
  },
  async put(key, bytes, mimeType) {
    await bucket();
    const { error } = await createAdminSupabase().storage.from(BUCKET).upload(key, bytes, { contentType: mimeType, upsert: false });
    if (error) throw error;
  },
  async inspect(key) {
    const files = createAdminSupabase().storage.from(BUCKET);
    const { data: info } = await files.info(key);
    if (!info) return null;
    const { data: signed, error } = await files.createSignedUrl(key, 60);
    if (error) throw error;
    const response = await fetch(signed.signedUrl, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Storage answered ${response.status}`);
    // Stop after the first bytes even if the range was ignored.
    const reader = response.body!.getReader();
    const chunks: Uint8Array[] = [];
    let read = 0;
    while (read < HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      read += value.length;
    }
    await reader.cancel().catch(() => undefined);
    return { size: info.size ?? 0, mimeType: info.contentType ?? "", head: Buffer.concat(chunks).subarray(0, HEAD_BYTES) };
  },
  async read(key) {
    const { data, error } = await createAdminSupabase().storage.from(BUCKET).download(key);
    if (error) throw error;
    return Buffer.from(await data.arrayBuffer());
  },
  async link(key, seconds, downloadAs) {
    const { data, error } = await createAdminSupabase().storage.from(BUCKET).createSignedUrl(key, seconds, downloadAs ? { download: downloadAs } : undefined);
    if (error) throw error;
    return data.signedUrl;
  },
  async copy(from, to) {
    const { error } = await createAdminSupabase().storage.from(BUCKET).copy(from, to);
    if (error) throw error;
  },
  async remove(keys) {
    for (let at = 0; at < keys.length; at += 500) {
      const { error } = await createAdminSupabase().storage.from(BUCKET).remove(keys.slice(at, at + 500));
      if (error) throw error;
    }
  },
};

let current: ChatStorage = supabaseStorage;
export const storage = (): ChatStorage => current;
/** Tests keep files in memory. */
export function setStorage(next: ChatStorage | null): void {
  current = next ?? supabaseStorage;
}
