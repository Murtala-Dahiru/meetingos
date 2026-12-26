import { put } from "@/lib/communicate/client";

/** The browser's side of adding a file to a message: permission, upload to storage, check. */

type Answer = { ok?: boolean; message?: string; fileId?: string; uploadUrl?: string; contentType?: string } | null;

async function ask(path: string, method: string, body?: unknown): Promise<NonNullable<Answer>> {
  const response = await fetch(`/api/inbox/${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  }).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as Answer;
  return answer ?? { ok: false, message: "You appear to be offline." };
}

export const removeDraftFile = (fileId: string) => ask(`draft-files/${fileId}`, "DELETE");

export async function uploadDraftFile(
  draftId: string,
  file: File,
  options: { onProgress: (fraction: number) => void; signal: AbortSignal },
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const permit = await ask(`drafts/${draftId}/files`, "POST", { fileName: file.name, sizeBytes: file.size });
  if (!permit.ok || !permit.fileId || !permit.uploadUrl) return { ok: false, message: permit.message ?? `${file.name} couldn't be added.` };
  const sent = await put(permit.uploadUrl, file, permit.contentType!, options);
  const checked = sent === "ok" ? await ask(`draft-files/${permit.fileId}`, "POST") : null;
  if (checked?.ok) return { ok: true, id: permit.fileId };
  void removeDraftFile(permit.fileId);
  return { ok: false, message: checked?.message ?? `${file.name} couldn't be uploaded. Check your connection and try again.` };
}
