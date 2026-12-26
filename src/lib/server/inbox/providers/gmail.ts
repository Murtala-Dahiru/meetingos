import { randomBytes } from "node:crypto";
import type { SearchQuery } from "@/lib/inbox/search";
import type {
  AdapterAccountContext,
  AdapterAttachment,
  AdapterChangeBatch,
  AdapterMessage,
  AdapterSendResult,
  AdapterThread,
  EmailProviderAdapter,
} from "@/lib/inbox/providers/types";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { mapLimited, providerFetch, providerJson } from "@/lib/server/inbox/providers/http";
import { buildMimeMessage, parseAddressList } from "@/lib/server/inbox/providers/mime";

/**
 * Gmail adapter (Gmail API v1).
 *
 * Full sync lists threads page by page. The mailbox position (historyId) is
 * read before the first page, so mail that arrives during a long full sync is
 * picked up by the next incremental run instead of being missed.
 * Incremental sync reads the history log and refetches each changed thread.
 */

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const UPLOAD = "https://gmail.googleapis.com/upload/gmail/v1/users/me";
const PAGE_SIZE = 25;
const PARALLEL = 5;

export function gmailSyncDays(): number {
  const days = Number.parseInt(process.env.INBOX_INITIAL_SYNC_DAYS ?? "90", 10);
  return Number.isFinite(days) && days > 0 ? days : 90;
}

/* ─── Wire types ──────────────────────────────────────────────────────────── */

interface GmailHeader {
  name: string;
  value: string;
}
interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}
interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
}
interface GmailThread {
  id: string;
  historyId: string;
  messages?: GmailMessage[];
}
interface HistoryPage {
  history?: { messages?: { threadId: string }[] }[];
  nextPageToken?: string;
  historyId: string;
}

/** Cursor: `full` while paging a full sync, `inc` for incremental runs. */
type Cursor =
  | { mode: "full"; historyId: string; page: string; query: string }
  | { mode: "inc"; historyId: string; page?: string };

function parseCursor(raw: string): Cursor {
  try {
    const cursor = JSON.parse(raw) as Cursor;
    if ((cursor.mode === "full" || cursor.mode === "inc") && cursor.historyId) return cursor;
  } catch {
    // handled below
  }
  throw new ProviderError("cursor-expired", "Unreadable Gmail cursor");
}

/* ─── Parsing ─────────────────────────────────────────────────────────────── */

const header = (part: GmailPart | undefined, name: string) =>
  part?.headers?.find((item) => item.name.toLowerCase() === name.toLowerCase())?.value;

function decodeBody(part: GmailPart): string {
  if (!part.body?.data) return "";
  const bytes = Buffer.from(part.body.data, "base64url");
  const charset = header(part, "Content-Type")?.match(/charset="?([\w-]+)"?/i)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

const decodeEntities = (text: string) =>
  text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

export function parseGmailMessage(message: GmailMessage): AdapterMessage {
  let plain = "";
  let html = "";
  const attachments: AdapterAttachment[] = [];

  const visit = (part: GmailPart | undefined) => {
    if (!part) return;
    const type = part.mimeType?.toLowerCase() ?? "";
    const contentId = header(part, "Content-ID")?.replace(/^<|>$/g, "");
    if (part.body?.attachmentId || part.filename) {
      if (part.body?.attachmentId) {
        const disposition = header(part, "Content-Disposition")?.toLowerCase() ?? "";
        attachments.push({
          filename: part.filename || (type.startsWith("text/") ? "message.txt" : "attachment"),
          mimeType: type || "application/octet-stream",
          // Attachment ids change on every request; the part position does not.
          externalId: (part as { partId?: string }).partId ?? part.body.attachmentId,
          sizeBytes: part.body.size ?? 0,
          isInline: Boolean(contentId) && !disposition.startsWith("attachment"),
          contentId,
        });
      }
      return;
    }
    if (type === "text/plain") plain += (plain ? "\n" : "") + decodeBody(part);
    else if (type === "text/html") html += decodeBody(part);
    part.parts?.forEach(visit);
  };
  visit(message.payload);

  const from = parseAddressList(header(message.payload, "From"))[0] ?? { name: "Unknown sender", email: "unknown@invalid" };
  return {
    externalId: message.id,
    headerMessageId: header(message.payload, "Message-ID"),
    inReplyToHeader: header(message.payload, "In-Reply-To"),
    sentAt: new Date(Number(message.internalDate ?? 0)).toISOString(),
    from,
    to: parseAddressList(header(message.payload, "To")),
    cc: parseAddressList(header(message.payload, "Cc")),
    subject: header(message.payload, "Subject") ?? "",
    bodyPlain: plain.replace(/\r\n/g, "\n").trim(),
    bodyHtml: html || undefined,
    snippet: decodeEntities(message.snippet ?? ""),
    attachments,
    isFromOwner: message.labelIds?.includes("SENT") ?? false,
  };
}

/** Null when nothing visible is left (all messages trashed, spam or drafts). */
export function parseGmailThread(thread: GmailThread): AdapterThread | null {
  const visible = (thread.messages ?? []).filter(
    (message) => !message.labelIds?.some((label) => label === "TRASH" || label === "SPAM" || label === "DRAFT"),
  );
  if (visible.length === 0) return null;
  const messages = visible.map(parseGmailMessage).sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  const incoming = messages.filter((message) => !message.isFromOwner);
  const last = messages[messages.length - 1]!;
  const labels = new Set(visible.flatMap((message) => message.labelIds ?? []));
  // Mail to oneself is outgoing, and in the inbox all the same.
  const folder = incoming.length > 0 || labels.has("INBOX") ? "inbox" : "sent";
  return {
    externalId: thread.id,
    subject: messages[0]!.subject,
    folder,
    counterparty: incoming[incoming.length - 1]?.from ?? last.to[0] ?? last.from,
    messages,
    version: thread.historyId,
    state: {
      isRead: !labels.has("UNREAD"),
      isStarred: labels.has("STARRED"),
      isArchived: folder === "inbox" && !labels.has("INBOX"),
    },
    // Labels people make have ids like Label_12; all others are Gmail's own.
    labels: [...labels].filter((label) => label.startsWith("Label_")).sort(),
  };
}

/** Our search syntax in Gmail's words. Values are quoted, so they can't add operators. */
export function gmailQuery(query: SearchQuery): string {
  const quoted = (value: string) => `"${value.replace(/["\\]/g, " ").trim()}"`;
  const day = (date: Date) => `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
  return [
    ...query.terms.map(quoted),
    ...query.from.map((value) => `from:${quoted(value)}`),
    ...query.to.map((value) => `to:${quoted(value)}`),
    ...query.subject.map((value) => `subject:${quoted(value)}`),
    ...(query.hasAttachment ? ["has:attachment"] : []),
    ...(query.isRead === null ? [] : [query.isRead ? "is:read" : "is:unread"]),
    ...(query.isStarred ? ["is:starred"] : []),
    ...(query.after ? [`after:${day(query.after)}`] : []),
    // Gmail leaves the named day out, our search includes it.
    ...(query.before ? [`before:${day(new Date(query.before.getFullYear(), query.before.getMonth(), query.before.getDate() + 1))}`] : []),
    "-in:chats",
  ].join(" ");
}

/** A message with files is too big for JSON: Gmail takes those at its upload address. */
function uploadBody(mime: Buffer, threadId: string | undefined) {
  const boundary = `mos_${randomBytes(16).toString("hex")}`;
  return {
    type: `multipart/related; boundary="${boundary}"`,
    content: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(threadId ? { threadId } : {})}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`),
      mime,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

/* ─── Adapter ─────────────────────────────────────────────────────────────── */

async function getThread(account: AdapterAccountContext, id: string): Promise<AdapterThread | null> {
  try {
    const thread = await providerJson<GmailThread>(account, `${API}/threads/${encodeURIComponent(id)}?format=full`);
    return parseGmailThread(thread);
  } catch (error) {
    if (error instanceof ProviderError && error.code === "not-found") return null;
    throw error;
  }
}

async function fetchThreads(account: AdapterAccountContext, ids: string[]) {
  const results = await mapLimited(ids, PARALLEL, async (id) => ({ id, thread: await getThread(account, id) }));
  return {
    threads: results.flatMap((item) => (item.thread ? [item.thread] : [])),
    removedExternalIds: results.filter((item) => !item.thread).map((item) => item.id),
  };
}

async function fullPage(account: AdapterAccountContext, cursor: Extract<Cursor, { mode: "full" }> | null): Promise<AdapterChangeBatch> {
  const historyId =
    cursor?.historyId ?? (await providerJson<{ historyId: string }>(account, `${API}/profile`)).historyId;
  const query = cursor?.query ?? `newer_than:${gmailSyncDays()}d -in:chats`;
  const params = new URLSearchParams({ maxResults: String(PAGE_SIZE), q: query });
  if (cursor) params.set("pageToken", cursor.page);
  const page = await providerJson<{ threads?: { id: string }[]; nextPageToken?: string }>(
    account,
    `${API}/threads?${params.toString()}`,
  );
  const batch = await fetchThreads(account, (page.threads ?? []).map((thread) => thread.id));
  return {
    ...batch,
    hasMore: Boolean(page.nextPageToken),
    nextCursor: page.nextPageToken
      ? JSON.stringify({ mode: "full", historyId, page: page.nextPageToken, query } satisfies Cursor)
      : null,
    syncedCursor: JSON.stringify({ mode: "inc", historyId } satisfies Cursor),
  };
}

async function historyPage(account: AdapterAccountContext, cursor: Extract<Cursor, { mode: "inc" }>): Promise<AdapterChangeBatch> {
  const params = new URLSearchParams({ startHistoryId: cursor.historyId, maxResults: "100" });
  if (cursor.page) params.set("pageToken", cursor.page);
  let page: HistoryPage;
  try {
    page = await providerJson<HistoryPage>(account, `${API}/history?${params.toString()}`);
  } catch (error) {
    // Gmail answers 404 when the position is older than its history log.
    if (error instanceof ProviderError && error.code === "not-found") {
      throw new ProviderError("cursor-expired", "Gmail history expired");
    }
    throw error;
  }
  const ids = [...new Set((page.history ?? []).flatMap((item) => (item.messages ?? []).map((message) => message.threadId)))];
  const batch = await fetchThreads(account, ids);
  return {
    ...batch,
    hasMore: Boolean(page.nextPageToken),
    nextCursor: page.nextPageToken
      ? JSON.stringify({ mode: "inc", historyId: cursor.historyId, page: page.nextPageToken } satisfies Cursor)
      : null,
    syncedCursor: JSON.stringify({ mode: "inc", historyId: page.historyId } satisfies Cursor),
  };
}

export const gmailAdapter: EmailProviderAdapter = {
  id: "gmail",
  capabilities: { star: true, archive: true, snooze: true, pushState: true },

  listThreads(account, raw) {
    if (raw === null) return fullPage(account, null);
    const cursor = parseCursor(raw);
    return cursor.mode === "full" ? fullPage(account, cursor) : historyPage(account, cursor);
  },

  getThread,

  async send(account, input): Promise<AdapterSendResult> {
    const mime = buildMimeMessage({ name: account.displayName, email: account.emailAddress }, input);
    const sent = await providerJson<{ id: string; threadId: string }>(
      account,
      input.attachments?.length ? `${UPLOAD}/messages/send?uploadType=multipart` : `${API}/messages/send`,
      {
        method: "POST",
        retry: false,
        ...(input.attachments?.length
          ? { body: uploadBody(mime, input.threadExternalId) }
          : { json: { raw: mime.toString("base64url"), ...(input.threadExternalId ? { threadId: input.threadExternalId } : {}) } }),
      },
    );
    return { externalId: sent.id, threadExternalId: sent.threadId, sentAt: new Date().toISOString() };
  },

  async findSent(account, messageIdHeader): Promise<AdapterSendResult | null> {
    const id = messageIdHeader.replace(/^<|>$/g, "");
    const params = new URLSearchParams({ q: `rfc822msgid:${id}`, maxResults: "1" });
    const found = await providerJson<{ messages?: { id: string; threadId: string }[] }>(
      account,
      `${API}/messages?${params.toString()}`,
    );
    const message = found.messages?.[0];
    return message
      ? { externalId: message.id, threadExternalId: message.threadId, sentAt: new Date().toISOString() }
      : null;
  },

  async removeThread(account, id) {
    await providerFetch(account, `${API}/threads/${encodeURIComponent(id)}/trash`, { method: "POST" });
  },

  async modifyThread(account, id, change) {
    const addLabelIds: string[] = [];
    const removeLabelIds: string[] = [];
    const set = (label: string, on: boolean) => (on ? addLabelIds : removeLabelIds).push(label);
    if (change.isRead !== undefined) set("UNREAD", !change.isRead);
    if (change.isStarred !== undefined) set("STARRED", change.isStarred);
    if (change.isArchived !== undefined) set("INBOX", !change.isArchived);
    if (change.addLabel) set(change.addLabel, true);
    if (change.removeLabel) set(change.removeLabel, false);
    if (addLabelIds.length + removeLabelIds.length === 0) return;
    await providerFetch(account, `${API}/threads/${encodeURIComponent(id)}/modify`, {
      method: "POST",
      json: { addLabelIds, removeLabelIds },
    });
  },

  async listLabels(account) {
    const { labels = [] } = await providerJson<{ labels?: { id: string; name: string; type?: string }[] }>(account, `${API}/labels`);
    return labels.filter((label) => label.type === "user").map(({ id, name }) => ({ id, name }));
  },

  async searchThreads(account, query) {
    const params = new URLSearchParams({ maxResults: String(PAGE_SIZE), q: gmailQuery(query) });
    const page = await providerJson<{ threads?: { id: string }[] }>(account, `${API}/threads?${params.toString()}`);
    return (await fetchThreads(account, (page.threads ?? []).map((thread) => thread.id))).threads;
  },

  async fetchAttachment(account, messageId, partId): Promise<Buffer> {
    const message = await providerJson<GmailMessage>(
      account,
      `${API}/messages/${encodeURIComponent(messageId)}?format=full`,
    );
    const find = (part: (GmailPart & { partId?: string }) | undefined): GmailPart | null => {
      if (!part) return null;
      if ((part.partId === partId || part.body?.attachmentId === partId) && part.body?.attachmentId) return part;
      for (const child of part.parts ?? []) {
        const match = find(child);
        if (match) return match;
      }
      return null;
    };
    const part = find(message.payload);
    if (!part?.body?.attachmentId) throw new ProviderError("not-found", "Attachment not found");
    const content = await providerJson<{ data?: string }>(
      account,
      `${API}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(part.body.attachmentId)}`,
    );
    return Buffer.from(content.data ?? "", "base64url");
  },
};
