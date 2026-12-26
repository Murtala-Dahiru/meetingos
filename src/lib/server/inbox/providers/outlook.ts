import { createHash } from "node:crypto";
import type { SearchQuery } from "@/lib/inbox/search";
import type {
  AdapterAccountContext,
  AdapterAttachment,
  AdapterChangeBatch,
  AdapterMessage,
  AdapterParticipant,
  AdapterSendInput,
  AdapterSendResult,
  AdapterThread,
  EmailProviderAdapter,
  OutgoingAttachment,
} from "@/lib/inbox/providers/types";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { mapLimited, providerFetch, providerJson, type ProviderRequest } from "@/lib/server/inbox/providers/http";
import { gmailSyncDays as syncDays } from "@/lib/server/inbox/providers/gmail";

/**
 * Outlook adapter (Microsoft Graph v1.0).
 *
 * Graph tracks changes per folder and per message, while the Inbox works with
 * threads. Each run therefore walks the delta feed of the inbox, sent and
 * archive folders, collects the conversations that changed, and refetches
 * those. Immutable ids keep message identity stable when a message is moved.
 */

const ROOT = "https://graph.microsoft.com/v1.0/me";
const FOLDERS = ["inbox", "sentitems", "archive"] as const;
const PARALLEL = 4; // Graph allows four concurrent requests per mailbox
/** Larger files go up in pieces, which Graph wants in multiples of 320 KB. */
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const PIECE_BYTES = 12 * 320 * 1024;
const SEARCH_RESULTS = 25;
const MESSAGE_FIELDS =
  "id,conversationId,internetMessageId,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isRead,isDraft,flag,hasAttachments,bodyPreview,body,parentFolderId,changeKey,categories";

interface GraphAddress {
  emailAddress?: { name?: string; address?: string };
}
interface GraphMessage {
  id: string;
  conversationId?: string;
  internetMessageId?: string;
  subject?: string;
  from?: GraphAddress;
  toRecipients?: GraphAddress[];
  ccRecipients?: GraphAddress[];
  receivedDateTime?: string;
  sentDateTime?: string;
  isRead?: boolean;
  isDraft?: boolean;
  flag?: { flagStatus?: string };
  hasAttachments?: boolean;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  parentFolderId?: string;
  changeKey?: string;
  categories?: string[];
  "@removed"?: { reason?: string };
}
interface GraphPage<T> {
  value: T[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

/** Position per folder, plus where the current run is. */
interface Cursor {
  links: (string | null)[];
  folder: number;
  page: string | null;
}

/** Links come back from Graph and are stored; never follow them elsewhere. */
function graphUrl(url: string): string {
  if (!url.startsWith("https://graph.microsoft.com/")) {
    throw new ProviderError("cursor-expired", "Unexpected Graph link");
  }
  return url;
}

function parseCursor(raw: string): Cursor {
  try {
    const cursor = JSON.parse(raw) as Cursor;
    if (Array.isArray(cursor.links) && cursor.links.length === FOLDERS.length) return cursor;
  } catch {
    // handled below
  }
  throw new ProviderError("cursor-expired", "Unreadable Outlook cursor");
}

const withIds = (request: ProviderRequest = {}): ProviderRequest => ({
  ...request,
  headers: { Prefer: 'IdType="ImmutableId"', ...request.headers },
});
const graph = <T>(account: AdapterAccountContext, url: string, request?: ProviderRequest) =>
  providerJson<T>(account, graphUrl(url), withIds(request));
const messageUrl = (id: string) => `${ROOT}/messages/${encodeURIComponent(id)}`;
const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;

/* ─── Folder ids ──────────────────────────────────────────────────────────── */

interface FolderIds {
  inbox: string | null;
  sentitems: string | null;
  archive: string | null;
  deleteditems: string | null;
  junkemail: string | null;
}
const folderCache = new WeakMap<AdapterAccountContext, Promise<FolderIds>>();

function folderIds(account: AdapterAccountContext): Promise<FolderIds> {
  let pending = folderCache.get(account);
  if (!pending) {
    const names = ["inbox", "sentitems", "archive", "deleteditems", "junkemail"] as const;
    pending = mapLimited(names, PARALLEL, async (name) => {
      try {
        return (await graph<{ id: string }>(account, `${ROOT}/mailFolders/${name}?$select=id`)).id;
      } catch (error) {
        // A mailbox may have no archive folder yet.
        if (error instanceof ProviderError && error.code === "not-found") return null;
        throw error;
      }
    }).then(
      ([inbox, sentitems, archive, deleteditems, junkemail]) =>
        ({ inbox, sentitems, archive, deleteditems, junkemail }) as FolderIds,
    );
    pending.catch(() => folderCache.delete(account));
    folderCache.set(account, pending);
  }
  return pending;
}

/* ─── Threads ─────────────────────────────────────────────────────────────── */

const participant = (address: GraphAddress | undefined): AdapterParticipant => {
  const email = address?.emailAddress?.address?.toLowerCase() ?? "unknown@invalid";
  return { email, name: address?.emailAddress?.name || email };
};

async function conversationMessages(account: AdapterAccountContext, conversationId: string): Promise<GraphMessage[]> {
  const params = new URLSearchParams({
    $filter: `conversationId eq ${quote(conversationId)}`,
    $select: MESSAGE_FIELDS,
    $top: "50",
  });
  let url: string | undefined = `${ROOT}/messages?${params.toString()}`;
  const messages: GraphMessage[] = [];
  while (url) {
    const page: GraphPage<GraphMessage> = await graph(account, url);
    messages.push(...page.value);
    url = page["@odata.nextLink"];
  }
  const folders = await folderIds(account);
  return messages.filter(
    (message) =>
      !message.isDraft &&
      message.parentFolderId !== folders.deleteditems &&
      message.parentFolderId !== folders.junkemail,
  );
}

async function listAttachments(account: AdapterAccountContext, messageId: string): Promise<AdapterAttachment[]> {
  const page = await graph<
    GraphPage<{ id: string; name?: string; contentType?: string; size?: number; isInline?: boolean; contentId?: string }>
  >(
    account,
    `${messageUrl(messageId)}/attachments?$select=id,name,contentType,size,isInline,microsoft.graph.fileAttachment/contentId`,
  );
  return page.value.map((item) => ({
    filename: item.name || "attachment",
    mimeType: item.contentType || "application/octet-stream",
    externalId: item.id,
    sizeBytes: item.size ?? 0,
    isInline: Boolean(item.isInline && item.contentId),
    contentId: item.contentId?.replace(/^<|>$/g, "") || undefined,
  }));
}

async function getThread(account: AdapterAccountContext, conversationId: string): Promise<AdapterThread | null> {
  const raw = await conversationMessages(account, conversationId);
  if (raw.length === 0) return null;
  const folders = await folderIds(account);
  const owner = account.emailAddress.toLowerCase();
  raw.sort((a, b) => (a.sentDateTime ?? "").localeCompare(b.sentDateTime ?? ""));

  const isOutgoing = (message: GraphMessage) =>
    message.parentFolderId === folders.sentitems || participant(message.from).email === owner;

  const messages = await mapLimited(raw, PARALLEL, async (message): Promise<AdapterMessage> => {
    const isHtml = message.body?.contentType?.toLowerCase() === "html";
    const content = message.body?.content ?? "";
    return {
      externalId: message.id,
      headerMessageId: message.internetMessageId,
      sentAt: new Date(message.sentDateTime ?? message.receivedDateTime ?? 0).toISOString(),
      from: participant(message.from),
      to: (message.toRecipients ?? []).map(participant),
      cc: (message.ccRecipients ?? []).map(participant),
      subject: message.subject ?? "",
      bodyPlain: isHtml ? "" : content.replace(/\r\n/g, "\n").trim(),
      bodyHtml: isHtml ? content : undefined,
      snippet: (message.bodyPreview ?? "").replace(/\s+/g, " ").trim().slice(0, 180),
      // Graph reports inline-only images as "no attachments".
      attachments:
        message.hasAttachments || /src=["']?cid:/i.test(content) ? await listAttachments(account, message.id) : [],
      isFromOwner: isOutgoing(message),
    };
  });

  const incomingRaw = raw.filter((message) => !isOutgoing(message));
  const inInbox = raw.some((message) => message.parentFolderId === folders.inbox);
  const incoming = messages.filter((message) => !message.isFromOwner);
  const last = messages[messages.length - 1]!;
  return {
    externalId: conversationId,
    subject: messages[0]!.subject,
    // Mail to oneself is outgoing, and in the inbox all the same.
    folder: incoming.length > 0 || inInbox ? "inbox" : "sent",
    counterparty: incoming[incoming.length - 1]?.from ?? last.to[0] ?? last.from,
    messages,
    version: createHash("sha256")
      .update(raw.map((message) => `${message.id}:${message.changeKey}:${message.parentFolderId}`).join("|"))
      .digest("hex")
      .slice(0, 24),
    state: {
      isRead: incomingRaw.every((message) => message.isRead !== false),
      isStarred: raw.some((message) => message.flag?.flagStatus === "flagged"),
      isArchived: incomingRaw.length > 0 && !inInbox,
    },
    labels: [...new Set(raw.flatMap((message) => message.categories ?? []))].sort(),
  };
}

/* ─── Sending ─────────────────────────────────────────────────────────────── */

const recipients = (list: AdapterParticipant[]) =>
  list.map((item) => ({ emailAddress: { address: item.email, name: item.name } }));

/** One file in pieces. The address Graph gives for it is the permission: our token stays here. */
async function uploadLarge(account: AdapterAccountContext, messageId: string, file: OutgoingAttachment): Promise<void> {
  const size = file.content.byteLength;
  const session = await graph<{ uploadUrl: string }>(account, `${messageUrl(messageId)}/attachments/createUploadSession`, {
    method: "POST",
    retry: false,
    json: { AttachmentItem: { attachmentType: "file", name: file.filename, contentType: file.mimeType, size } },
  });
  if (!session.uploadUrl?.startsWith("https://")) throw new ProviderError("rejected", "Outlook gave no address for the file");
  for (let start = 0; start < size; start += PIECE_BYTES) {
    const piece = file.content.subarray(start, start + PIECE_BYTES);
    const response = await fetch(session.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "Content-Range": `bytes ${start}-${start + piece.byteLength - 1}/${size}` },
      body: new Uint8Array(piece),
      signal: AbortSignal.timeout(45_000),
      redirect: "error",
    }).catch((cause: unknown) => {
      throw new ProviderError("unavailable", "The upload to Outlook was interrupted", { cause });
    });
    if (!response.ok) throw new ProviderError(response.status >= 500 || response.status === 429 ? "unavailable" : "rejected", `Outlook refused "${file.filename}" (${response.status})`);
  }
}

async function prepareDraft(account: AdapterAccountContext, input: AdapterSendInput): Promise<GraphMessage> {
  const content = {
    subject: input.subject,
    body: { contentType: "text", content: input.bodyPlain },
    toRecipients: recipients(input.to),
    ccRecipients: recipients(input.cc),
    bccRecipients: recipients(input.bcc),
    internetMessageId: input.messageIdHeader,
  };
  let draft: GraphMessage;
  if (input.replyToExternalId) {
    // createReply keeps the thread headers; the content is then replaced.
    draft = await graph<GraphMessage>(account, `${messageUrl(input.replyToExternalId)}/createReply`, {
      method: "POST",
      json: {},
      retry: false,
    });
    await graph(account, messageUrl(draft.id), { method: "PATCH", json: content });
  } else {
    draft = await graph<GraphMessage>(account, `${ROOT}/messages`, { method: "POST", json: content, retry: false });
  }
  for (const attachment of input.attachments ?? []) {
    if (attachment.content.byteLength > MAX_ATTACHMENT_BYTES) {
      await uploadLarge(account, draft.id, attachment);
      continue;
    }
    await graph(account, `${messageUrl(draft.id)}/attachments`, {
      method: "POST",
      retry: false,
      json: {
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: attachment.filename,
        contentType: attachment.mimeType,
        contentBytes: attachment.content.toString("base64"),
      },
    });
  }
  return draft;
}

/** Our search syntax in Graph's (KQL). It can't be combined with a filter, so the rest is checked by our own search. */
export function graphQuery(query: SearchQuery): string {
  const word = (value: string) => value.replace(/["\\():]/g, " ").replace(/\s+/g, " ").trim();
  const day = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const parts = [
    ...query.terms.map(word),
    ...query.from.map((value) => `from:${word(value)}`),
    ...query.to.map((value) => `to:${word(value)}`),
    ...query.subject.map((value) => `subject:${word(value)}`),
    ...(query.hasAttachment ? ["hasattachments:true"] : []),
    ...(query.after ? [`received>=${day(query.after)}`] : []),
    ...(query.before ? [`received<=${day(query.before)}`] : []),
  ].filter(Boolean);
  return parts.join(" AND ");
}

export const outlookAdapter: EmailProviderAdapter = {
  id: "outlook",
  capabilities: { star: true, archive: true, snooze: true, pushState: true },

  async listThreads(account, raw): Promise<AdapterChangeBatch> {
    const cursor: Cursor = raw === null ? { links: FOLDERS.map(() => null), folder: 0, page: null } : parseCursor(raw);
    const since = new Date(Date.now() - syncDays() * 86_400_000).toISOString();
    const start = new URLSearchParams({ $select: "id,conversationId", $filter: `receivedDateTime ge ${since}` });
    const url =
      cursor.page ??
      cursor.links[cursor.folder] ??
      `${ROOT}/mailFolders/${FOLDERS[cursor.folder]}/messages/delta?${start.toString()}`;

    let page: GraphPage<GraphMessage>;
    try {
      page = await graph<GraphPage<GraphMessage>>(account, url, {
        headers: { Prefer: 'IdType="ImmutableId", odata.maxpagesize=50' },
      });
    } catch (error) {
      const noArchive =
        error instanceof ProviderError && error.code === "not-found" && FOLDERS[cursor.folder] === "archive";
      if (!noArchive) throw error;
      page = { value: [] };
    }

    const changed = [
      ...new Set(page.value.flatMap((item) => (!item["@removed"] && item.conversationId ? [item.conversationId] : []))),
    ];
    const results = await mapLimited(changed, 2, async (id) => ({ id, thread: await getThread(account, id) }));

    const links = [...cursor.links];
    let next: Cursor | null;
    if (page["@odata.nextLink"]) {
      next = { ...cursor, page: page["@odata.nextLink"] };
    } else {
      links[cursor.folder] = page["@odata.deltaLink"] ?? null;
      next = cursor.folder + 1 < FOLDERS.length ? { links, folder: cursor.folder + 1, page: null } : null;
    }
    return {
      threads: results.flatMap((item) => (item.thread ? [item.thread] : [])),
      removedExternalIds: results.filter((item) => !item.thread).map((item) => item.id),
      removedMessageExternalIds: page.value.filter((item) => item["@removed"]).map((item) => item.id),
      hasMore: next !== null,
      nextCursor: next ? JSON.stringify(next) : null,
      syncedCursor: JSON.stringify({ links, folder: 0, page: null } satisfies Cursor),
    };
  },

  getThread,

  async send(account, input): Promise<AdapterSendResult> {
    let draft: GraphMessage;
    try {
      draft = await prepareDraft(account, input);
    } catch (error) {
      // Nothing has been sent yet, so this is always safe to repeat.
      if (error instanceof ProviderError) {
        throw new ProviderError(error.code, error.message, { retryAfterMs: error.retryAfterMs, cause: error });
      }
      throw error;
    }
    await providerFetch(account, `${messageUrl(draft.id)}/send`, withIds({ method: "POST", retry: false }));
    return {
      externalId: draft.id,
      threadExternalId: draft.conversationId ?? input.threadExternalId ?? "",
      sentAt: new Date().toISOString(),
    };
  },

  async findSent(account, messageIdHeader): Promise<AdapterSendResult | null> {
    const params = new URLSearchParams({
      $filter: `internetMessageId eq ${quote(messageIdHeader)}`,
      $select: "id,conversationId,isDraft,sentDateTime",
    });
    const page = await graph<GraphPage<GraphMessage>>(account, `${ROOT}/messages?${params.toString()}`);
    const sent = page.value.find((message) => !message.isDraft);
    return sent
      ? {
          externalId: sent.id,
          threadExternalId: sent.conversationId ?? "",
          sentAt: sent.sentDateTime ?? new Date().toISOString(),
        }
      : null;
  },

  async removeThread(account, conversationId) {
    const messages = await conversationMessages(account, conversationId);
    await mapLimited(messages, PARALLEL, (message) =>
      providerFetch(
        account,
        `${messageUrl(message.id)}/move`,
        withIds({ method: "POST", json: { destinationId: "deleteditems" } }),
      ),
    );
  },

  async modifyThread(account, conversationId, change) {
    const folders = await folderIds(account);
    const messages = await conversationMessages(account, conversationId);
    const incoming = messages.filter((message) => message.parentFolderId !== folders.sentitems);
    const patch = (id: string, json: unknown) =>
      providerFetch(account, messageUrl(id), withIds({ method: "PATCH", json }));

    if (change.isRead !== undefined) {
      const targets = incoming.filter((message) => message.isRead !== change.isRead);
      await mapLimited(targets, PARALLEL, (message) => patch(message.id, { isRead: change.isRead }));
    }
    if (change.isStarred !== undefined) {
      const latest = [...messages].sort((a, b) => (b.sentDateTime ?? "").localeCompare(a.sentDateTime ?? ""))[0];
      const targets = change.isStarred
        ? latest
          ? [latest]
          : []
        : messages.filter((message) => message.flag?.flagStatus === "flagged");
      await mapLimited(targets, PARALLEL, (message) =>
        patch(message.id, { flag: { flagStatus: change.isStarred ? "flagged" : "notFlagged" } }),
      );
    }
    if (change.addLabel) {
      const { addLabel } = change;
      const targets = messages.filter((message) => !message.categories?.includes(addLabel));
      await mapLimited(targets, PARALLEL, (message) => patch(message.id, { categories: [...(message.categories ?? []), addLabel] }));
    }
    if (change.removeLabel) {
      const { removeLabel } = change;
      const targets = messages.filter((message) => message.categories?.includes(removeLabel));
      await mapLimited(targets, PARALLEL, (message) => patch(message.id, { categories: message.categories!.filter((name) => name !== removeLabel) }));
    }
    if (change.isArchived !== undefined) {
      const source = change.isArchived ? folders.inbox : folders.archive;
      const targets = incoming.filter((message) => message.parentFolderId === source);
      await mapLimited(targets, PARALLEL, (message) =>
        providerFetch(
          account,
          `${messageUrl(message.id)}/move`,
          withIds({ method: "POST", json: { destinationId: change.isArchived ? "archive" : "inbox" } }),
        ),
      );
    }
  },

  /** Categories in use come with the messages; the full list would need one more permission. */
  async searchThreads(account, query) {
    const search = graphQuery(query);
    if (!search) return [];
    const params = new URLSearchParams({ $search: `"${search}"`, $select: "id,conversationId", $top: String(SEARCH_RESULTS) });
    const page = await graph<GraphPage<GraphMessage>>(account, `${ROOT}/messages?${params.toString()}`);
    const ids = [...new Set(page.value.flatMap((item) => (item.conversationId ? [item.conversationId] : [])))];
    const threads = await mapLimited(ids, 2, (id) => getThread(account, id));
    return threads.filter((thread) => thread !== null);
  },

  async fetchAttachment(account, messageId, attachmentId): Promise<Buffer> {
    const response = await providerFetch(
      account,
      `${messageUrl(messageId)}/attachments/${encodeURIComponent(attachmentId)}/$value`,
      withIds(),
    );
    return Buffer.from(await response.arrayBuffer());
  },
};
