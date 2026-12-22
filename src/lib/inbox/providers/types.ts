import type { ProviderId } from "@/lib/inbox/model";

/**
 * The provider-adapter contract (Part 3.1). Every email provider implements
 * this interface against its own API; the sync engine and operations layer
 * only ever talk to this contract. Both Gmail and Outlook target the same
 * normalized model — provider specifics never leak into the Inbox UI.
 *
 * State semantics: read/star/archive are user actions stored locally in
 * InboxState. Adapters that can push state back to the provider (Gmail
 * labels, Graph isRead) implement `pushStateChange`; otherwise the state is
 * local-first and the UI documents it.
 */

export interface AdapterParticipant {
  name: string;
  email: string;
}

export interface AdapterAttachment {
  filename: string;
  mimeType: string;
  /** Base64 content, written to server storage at ingest. */
  contentBase64: string;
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
}

export interface AdapterThread {
  externalId: string;
  subject: string;
  /** "inbox" | "sent" — sent threads list their recipients as counterparty. */
  folder: "inbox" | "sent";
  /** Counterparty for list rows (sender, or first recipient when sent). */
  counterparty: AdapterParticipant;
  messages: AdapterMessage[];
  /** Monotonic version; changes whenever the thread changes remotely. */
  version: string;
  /** Revision number used by cursors (>= 1). */
  revision: number;
}

export interface AdapterChangeBatch {
  threads: AdapterThread[];
  /** Threads the provider reports as deleted since the cursor. */
  removedExternalIds: string[];
  /** Continue pagination with this cursor; null when this run is complete. */
  nextCursor: string | null;
  hasMore: boolean;
  /** The cursor the engine should persist for the next incremental run. */
  syncedCursor: string;
}

export interface AdapterAccountContext {
  userId: string;
  connectedAccountId: string;
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
  /** Decrypted provider credentials (absent for the development provider). */
  credentials?: {
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: string;
    scopes: string[];
  };
}

export interface AdapterSendInput {
  to: AdapterParticipant[];
  cc: AdapterParticipant[];
  bcc: AdapterParticipant[];
  subject: string;
  bodyPlain: string;
  /** For reply threading when the provider supports it. */
  threadExternalId?: string;
  inReplyToHeader?: string;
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
  /** Provider can receive pushed read/star state changes. */
  pushState: boolean;
}

export interface AdapterSendError extends Error {
  /** Retryable failures (network, 5xx, rate limit) vs permanent (invalid). */
  retryable: boolean;
}

export interface EmailProviderAdapter {
  readonly id: ProviderId;
  readonly capabilities: AdapterCapabilities;

  /**
   * Page through threads changed since the cursor. `cursor === null` means
   * initial synchronization. Implementations must be idempotent — returning
   * the same thread twice must be safe for the engine.
   */
  listThreads(account: AdapterAccountContext, cursor: string | null): Promise<AdapterChangeBatch>;

  /** Send a message. Must be idempotent per the draft's send key where the
   *  provider supports client-supplied ids; otherwise the engine guards. */
  send(account: AdapterAccountContext, input: AdapterSendInput): Promise<AdapterSendResult>;

  /** Delete a thread on the provider (used by explicit user deletes). */
  removeThread(account: AdapterAccountContext, threadExternalId: string): Promise<void>;

  /** Optional state push-back (Gmail labels, Graph isRead). */
  pushStateChange?(
    account: AdapterAccountContext,
    threadExternalId: string,
    change: { isRead?: boolean; isStarred?: boolean },
  ): Promise<void>;
}
