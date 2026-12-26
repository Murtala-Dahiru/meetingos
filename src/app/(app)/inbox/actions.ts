"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { devMailboxEnabled } from "@/lib/inbox/providers/registry";
import {
  connectDevAccount,
  disconnectAccount,
  simulateIncomingForAccount,
  syncAccountNow,
} from "@/lib/server/inbox/accounts";
import {
  confirmFollowUp,
  createFollowUp,
  deleteConversation,
  deleteDraft,
  saveDraft,
  sendDraft,
  setArchived,
  setLabel,
  setPriorityOverride,
  setReadState,
  setSnoozed,
  setStarred,
  updateFollowUp,
  type OpResult,
} from "@/lib/server/inbox/operations";
import { searchMailboxes } from "@/lib/server/inbox/sync";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

/**
 * Server actions for the Inbox: session check, input validation, library call,
 * revalidation. Ownership is checked in the library, which starts every query
 * from the user id.
 */

export interface ActionResult<T = undefined> {
  ok: boolean;
  code?: string;
  message?: string;
  data?: T;
}

const id = z.string().min(1).max(100);
const ids = z.array(id).min(1).max(200);
const iso = z.iso.datetime({ offset: true });

/** Runs one action. `refresh: false` keeps background saves from reloading the page. */
async function run<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  operation: (userId: string, value: z.output<S>) => Promise<OpResult<T>>,
  options: { success?: string; refresh?: boolean } = {},
): Promise<ActionResult<T>> {
  const user = await getSessionUser();
  if (!user) return { ok: false, code: "signed-out", message: "Your session expired. Sign in again." };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid", message: "That request isn't valid." };
  try {
    const result = await operation(user.id, parsed.data);
    if (options.refresh !== false) {
      revalidatePath("/inbox");
      revalidatePath("/home");
    }
    return result.ok
      ? { ok: true, data: result.data, message: options.success }
      : { ok: false, code: result.code, message: result.message };
  } catch (error) {
    console.error("[inbox-action] failed", error instanceof Error ? error.name : "unknown");
    return { ok: false, code: "error", message: "Something went wrong. Try again." };
  }
}

/* ─── Accounts ────────────────────────────────────────────────────────────── */

type Plain<T> = ({ ok: true } & T) | { ok: false; message: string };
const asResult = <T extends object>(result: Plain<T>): OpResult =>
  result.ok ? { ok: true } : { ok: false, code: "error", message: result.message };

export async function connectDevAccountAction(): Promise<ActionResult> {
  return run(z.null(), null, async (userId) =>
    devMailboxEnabled()
      ? asResult(await connectDevAccount(userId))
      : { ok: false, code: "invalid", message: "The development mailbox isn't available here." },
  );
}

export async function disconnectAccountAction(accountId: string): Promise<ActionResult> {
  return run(id, accountId, async (userId, value) => asResult(await disconnectAccount(userId, value)), {
    success: "Account disconnected. Its mail was removed from MeetingOS.",
  });
}

export async function syncNowAction(accountId: string): Promise<ActionResult<{ changed: number }>> {
  return run(id, accountId, async (userId, value) => {
    const result = await syncAccountNow(userId, value);
    if (!result.ok) return { ok: false, code: "error", message: result.message };
    const { sync } = result;
    return sync.status === "failed"
      ? { ok: false, code: "error", message: sync.error ?? "The mailbox could not be synchronized." }
      : { ok: true, data: { changed: sync.upserted + sync.removed } };
  });
}

export async function simulateIncomingAction(accountId: string): Promise<ActionResult> {
  return run(id, accountId, async (userId, value) => asResult(await simulateIncomingForAccount(userId, value)), {
    success: "A sample message arrived.",
  });
}

/* ─── Triage ──────────────────────────────────────────────────────────────── */

export async function markReadAction(conversationIds: string[], isRead: boolean): Promise<ActionResult<{ count: number }>> {
  return run(z.object({ ids, isRead: z.boolean() }), { ids: conversationIds, isRead }, (userId, value) =>
    setReadState(userId, value.ids, value.isRead),
  );
}

export async function starAction(conversationIds: string[], isStarred: boolean): Promise<ActionResult<{ count: number }>> {
  return run(z.object({ ids, isStarred: z.boolean() }), { ids: conversationIds, isStarred }, (userId, value) =>
    setStarred(userId, value.ids, value.isStarred),
  );
}

export async function archiveAction(conversationIds: string[], archived: boolean): Promise<ActionResult<{ count: number }>> {
  return run(z.object({ ids, archived: z.boolean() }), { ids: conversationIds, archived }, (userId, value) =>
    setArchived(userId, value.ids, value.archived),
  );
}

export async function snoozeAction(conversationId: string, untilIso: string | null): Promise<ActionResult<{ count: number }>> {
  return run(z.object({ id, until: iso.nullable() }), { id: conversationId, until: untilIso }, (userId, value) =>
    setSnoozed(userId, value.id, value.until ? new Date(value.until) : null),
  );
}

export async function labelAction(conversationId: string, labelId: string, on: boolean): Promise<ActionResult> {
  return run(z.object({ id, label: z.string().min(1).max(300), on: z.boolean() }), { id: conversationId, label: labelId, on }, (userId, value) =>
    setLabel(userId, value.id, value.label, value.on),
  );
}

/** Looks for older mail at the provider, beyond what was imported. */
export async function searchMailboxAction(q: string, accountId: string | null): Promise<ActionResult<{ added: number }>> {
  return run(z.object({ q: z.string().min(1).max(400), accountId: id.nullable() }), { q, accountId }, async (userId, value) => {
    if (!rateLimit(`inbox-search:${userId}`, 10, 60_000).allowed) return { ok: false, code: "error", message: "Too many searches. Wait a minute." };
    const { added, failed } = await searchMailboxes(userId, value.q, value.accountId);
    return failed && added === 0 ? { ok: false, code: "error", message: failed } : { ok: true, data: { added } };
  });
}

export async function deleteConversationAction(conversationId: string): Promise<ActionResult> {
  return run(id, conversationId, deleteConversation);
}

export async function priorityOverrideAction(
  conversationId: string,
  override: "boost" | "mute" | null,
): Promise<ActionResult<{ count: number }>> {
  return run(
    z.object({ id, override: z.enum(["boost", "mute"]).nullable() }),
    { id: conversationId, override },
    (userId, value) => setPriorityOverride(userId, value.id, value.override),
  );
}

/* ─── Compose & drafts ────────────────────────────────────────────────────── */

const addresses = z.array(z.string().max(400)).max(200);

const draftSchema = z.object({
  draftId: id.optional(),
  accountId: id.nullish(),
  conversationId: id.nullish(),
  replyToMessageId: id.nullish(),
  composeKind: z.enum(["to", "reply", "reply-all", "forward"]),
  to: addresses,
  cc: addresses,
  bcc: addresses,
  subject: z.string().max(998),
  bodyPlain: z.string().max(500_000),
  scheduledAtIso: iso.nullish(),
});

export type DraftActionInput = z.input<typeof draftSchema>;

/** `background` is for autosave: it stores the draft without reloading the page. */
export async function saveDraftAction(
  input: DraftActionInput,
  options: { background?: boolean } = {},
): Promise<ActionResult<{ draftId: string }>> {
  return run(
    draftSchema,
    input,
    async (userId, { scheduledAtIso, ...draft }) => {
      const result = await saveDraft(userId, { ...draft, scheduledAt: scheduledAtIso ? new Date(scheduledAtIso) : null });
      return result.ok ? { ok: true, data: { draftId: result.data!.id } } : result;
    },
    { refresh: options.background !== true },
  );
}

export async function sendDraftAction(
  draftId: string,
  options: { resendUnconfirmed?: boolean } = {},
): Promise<ActionResult<{ conversationId: string | null; alreadySent: boolean }>> {
  return run(
    z.object({ id, resend: z.boolean() }),
    { id: draftId, resend: options.resendUnconfirmed === true },
    (userId, value) => sendDraft(userId, value.id, { resendUnconfirmed: value.resend }),
  );
}

export async function deleteDraftAction(draftId: string): Promise<ActionResult> {
  return run(id, draftId, deleteDraft);
}

/* ─── Follow-ups ──────────────────────────────────────────────────────────── */

export async function confirmFollowUpAction(followUpId: string): Promise<ActionResult> {
  return run(id, followUpId, confirmFollowUp);
}

export async function createFollowUpAction(input: {
  title: string;
  detail?: string | null;
  dueAtIso?: string | null;
  conversationId?: string | null;
}): Promise<ActionResult> {
  return run(
    z.object({
      title: z.string().max(500),
      detail: z.string().max(4000).nullish(),
      dueAtIso: iso.nullish(),
      conversationId: id.nullish(),
    }),
    input,
    (userId, { dueAtIso, ...value }) => createFollowUp(userId, { ...value, dueAt: dueAtIso ? new Date(dueAtIso) : null }),
  );
}

/** Only the fields that are present change; `null` clears a date. */
export async function updateFollowUpAction(
  followUpId: string,
  patch: {
    status?: "open" | "done" | "dismissed" | "snoozed";
    title?: string;
    detail?: string | null;
    completionNotes?: string;
    snoozedUntilIso?: string | null;
    dueAtIso?: string | null;
  },
): Promise<ActionResult> {
  const date = (value: string | null | undefined) => (value === undefined ? undefined : value ? new Date(value) : null);
  return run(
    z.object({
      id,
      status: z.enum(["open", "done", "dismissed", "snoozed"]).optional(),
      title: z.string().trim().min(1).max(200).optional(),
      detail: z.string().max(4000).nullable().optional(),
      completionNotes: z.string().max(2000).optional(),
      snoozedUntilIso: iso.nullable().optional(),
      dueAtIso: iso.nullable().optional(),
    }),
    { id: followUpId, ...patch },
    (userId, { id: target, snoozedUntilIso, dueAtIso, ...value }) =>
      updateFollowUp(userId, target, { ...value, snoozedUntil: date(snoozedUntilIso), dueAt: date(dueAtIso) }),
  );
}
