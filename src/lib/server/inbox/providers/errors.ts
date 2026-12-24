/**
 * One error type for every provider failure, so the engine can decide what to
 * do without knowing which provider it is talking to.
 */
export type ProviderErrorCode =
  | "auth" // token rejected or consent withdrawn: the user must reconnect
  | "forbidden" // the granted permissions do not cover this action
  | "not-found"
  | "conflict" // the item changed at the provider, or already exists
  | "cursor-expired" // incremental position is too old: run a full sync
  | "rate-limited"
  | "unavailable" // provider or network trouble before an answer arrived
  | "rejected"; // the provider understood and refused

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryAfterMs: number | null;
  /** True when a write may have been applied although no answer arrived. */
  readonly ambiguous: boolean;

  constructor(
    code: ProviderErrorCode,
    message: string,
    options: { retryAfterMs?: number | null; ambiguous?: boolean; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "ProviderError";
    this.code = code;
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.ambiguous = options.ambiguous ?? false;
  }

  get retryable(): boolean {
    return this.code === "rate-limited" || this.code === "unavailable";
  }
}

/** Text that is safe and useful to show the account owner. */
export function describeProviderError(error: unknown): string {
  if (!(error instanceof ProviderError)) return "Something went wrong while talking to the mailbox.";
  switch (error.code) {
    case "auth":
      return "MeetingOS no longer has access to this mailbox. Reconnect it to continue.";
    case "forbidden":
      return "The permissions granted to MeetingOS don't cover this action. Reconnect and allow the requested access.";
    case "not-found":
      return "The mailbox no longer has this item.";
    case "rate-limited":
      return "The mailbox provider is limiting requests. MeetingOS will try again shortly.";
    case "unavailable":
      return "The mailbox provider isn't responding. MeetingOS will try again shortly.";
    case "cursor-expired":
      return "The mailbox needs a full synchronization.";
    default:
      return "The mailbox provider refused the request.";
  }
}
