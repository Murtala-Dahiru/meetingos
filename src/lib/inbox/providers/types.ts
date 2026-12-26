import type { ProviderId } from "@/lib/inbox/model";
import type { SearchQuery } from "@/lib/inbox/search";

/**
 * The provider-adapter contract. Every email provider implements this
 * interface against its own API; the sync engine and operations layer only
 * talk to this contract, so provider specifics never leak into the Inbox UI.
 *
 * State semantics: when `capabilities.pushState` is true the provider owns
 * read/star/archive. Local changes are pushed with `modifyThread` and rolled
 * back when the provider rejects them. Otherwise that state is local only.
 */

export interface AdapterParticipant {
  name: string;
  email: string;
}

export interface AdapterAttachment {
  filename: string;
  mimeType: string;
  /** Base64 content, only inside the development mailbox's own store. */
  contentBase64?: string;
  /** Provider attachment id; content is fetched on request. */
  externalId?: string;
  sizeBytes?: number;
  isInline: boolean;
  contentId?: string;
}

export interface AdapterMessage {
  externalId: string;
  headerMessageId?: string;
  inReplyToHeader?: string;
  sentAt: string; // ISO
  from: AdapterParticipant;
  to: AdapterParticipant[];
  cc?: AdapterParticipant[];
  subject: string;
  bodyPlain: string;
  /** Raw provider HTML — sanitized at ingest, never stored raw. */
  bodyHtml?: string;
  snippet: string;
  signature?: string;
  attachments?: AdapterAttachment[];
  /** Authored by the account owner (aliases included), when the provider says so. */
  isFromOwner?: boolean;
}

export interface AdapterThreadState {
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
}

export interface AdapterThread {
  externalId: string;
  subject: string;
  /** "sent" when the thread holds only outgoing messages. */
  folder: "inbox" | "sent";
  /** Counterparty for list rows (sender, or first recipient when sent). */
  counterparty: AdapterParticipant;
  /** Chronological. */
  messages: AdapterMessage[];
  /** Changes whenever the thread changes remotely. */
  version: string;
  /** Revision number used by the development mailbox's cursor. */
  revision?: number;
  /** Provider-owned triage state (pushState providers only). */
  state?: AdapterThreadState;
  /** Ids of the owner's own labels (Gmail) or categories (Outlook) on this thread. */
  labels?: string[];
}

export interface AdapterLabel {
  id: string;
  name: string;
}

export interface AdapterChangeBatch {
  threads: AdapterThread[];
  /** Threads the provider reports as deleted since the cursor. */
  removedExternalIds: string[];
  /**
   * Messages that left a folder (deleted or moved). The engine resolves them
   * to threads and refreshes those, because only it knows the mapping.
   */
  removedMessageExternalIds?: string[];
  /** Continue pagination with this cursor; null when this run is complete. */
  nextCursor: string | null;
  hasMore: boolean;
  /** The cursor to persist once the run is complete. */
  syncedCursor: string;
}

export interface AdapterAccountContext {
  userId: string;
  connectedAccountId: string;
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
  /**
   * Returns a valid access token, refreshing it when needed. Pass
   * `forceRefresh` after the provider rejected a token that looked valid.
   * Absent for the development provider.
   */
  getAccessToken?: (options?: { forceRefresh?: boolean }) => Promise<string>;
}

export interface OutgoingAttachment {
  filename: string;
  mimeType: string;
  content: Buffer;
}

export interface AdapterSendInput {
  to: AdapterParticipant[];
  cc: AdapterParticipant[];
  bcc: AdapterParticipant[];
  subject: string;
  bodyPlain: string;
  attachments?: OutgoingAttachment[];
  threadExternalId?: string;
  /** Provider id of the message being answered (Graph threads by message). */
  replyToExternalId?: string;
  inReplyToHeader?: string;
  references?: string[];
  /** Stable RFC 5322 Message-ID derived from the draft's send key. */
  messageIdHeader: string;
}

export interface AdapterSendResult {
  externalId: string;
  threadExternalId: string;
  sentAt: string; // ISO
}

export interface AdapterCapabilities {
  star: boolean;
  archive: boolean;
  snooze: boolean;
  /** The provider owns read/star/archive and accepts changes. */
  pushState: boolean;
}

export interface AdapterStateChange {
  isRead?: boolean;
  isStarred?: boolean;
  isArchived?: boolean;
  addLabel?: string;
  removeLabel?: string;
}

export interface EmailProviderAdapter {
  readonly id: ProviderId;
  readonly capabilities: AdapterCapabilities;

  /**
   * Page through threads changed since the cursor. `cursor === null` means a
   * full synchronization. Returning the same thread twice is safe.
   * Throws ProviderError("cursor-expired") when a full run is required.
   */
  listThreads(account: AdapterAccountContext, cursor: string | null): Promise<AdapterChangeBatch>;

  /** Current state of one thread, or null when it no longer exists (or is in the trash). */
  getThread(account: AdapterAccountContext, threadExternalId: string): Promise<AdapterThread | null>;

  send(account: AdapterAccountContext, input: AdapterSendInput): Promise<AdapterSendResult>;

  /** Looks up a sent message by its Message-ID after an unclear send result. */
  findSent(account: AdapterAccountContext, messageIdHeader: string): Promise<AdapterSendResult | null>;

  /** Moves a thread to the provider's trash. Never a permanent delete. */
  removeThread(account: AdapterAccountContext, threadExternalId: string): Promise<void>;

  modifyThread?(
    account: AdapterAccountContext,
    threadExternalId: string,
    change: AdapterStateChange,
  ): Promise<void>;

  /** Labels the owner made. */
  listLabels?(account: AdapterAccountContext): Promise<AdapterLabel[]>;

  /** Threads of the whole mailbox that match, however old. Newest first, a page at most. */
  searchThreads?(account: AdapterAccountContext, query: SearchQuery): Promise<AdapterThread[]>;

  fetchAttachment?(
    account: AdapterAccountContext,
    messageExternalId: string,
    attachmentExternalId: string,
  ): Promise<Buffer>;
}
