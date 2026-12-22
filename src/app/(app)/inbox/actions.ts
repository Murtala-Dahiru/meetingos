"use server";

import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/lib/server/session";
import {
  connectDevAccount,
  disconnectAccount,
  simulateIncomingForAccount,
  syncAccountNow,
} from "@/lib/server/inbox/accounts";
import {
  deleteConversation,
  deleteDraft,
  saveDraft,
  sendDraft,
  setArchived,
  setPriorityOverride,
  setReadState,
  setSnoozed,
  setStarred,
  markOpened,
  confirmFollowUp,
  createFollowUp,
  updateFollowUp,
  type DraftInput,
} from "@/lib/server/inbox/operations";
import type { ComposeKind } from "@/lib/inbox/model";

/**
 * Server actions for the Universal Inbox. Thin, uniform wrappers: session
 * check → library call → revalidate → serializable result. Authorization
 * lives in the library layer (every query starts from userId).
 */

export interface ActionResult<T = undefined> {
  ok: boolean;
  message?: string;
  data?: T;
}

type ActionError = { ok: false; message: string };

async function guard(): Promise<{ userId: string } | { error: ActionError }> {
  const user = await getSessionUser();
  if (!user) {
    return { error: { ok: false, message: "Your session expired — sign in again." } };
  }
  return { userId: user.id };
}

function refresh() {
  revalidatePath("/inbox");
  revalidatePath("/home");
}

/* ─── Accounts ────────────────────────────────────────────────────────────── */

export async function connectDevAccountAction(): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await connectDevAccount(session.userId);
  refresh();
  if (!result.ok) return { ok: false, message: result.message };
  return {
    ok: true,
    message: `Development mailbox connected — ${result.sync.upserted} conversations synced (sample data, labeled throughout).`,
  };
}

export async function disconnectAccountAction(accountId: string): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await disconnectAccount(session.userId, accountId);
  refresh();
  return result.ok ? { ok: true, message: "Account disconnected and its synced data removed." } : { ok: false, message: result.message };
}

export async function syncNowAction(accountId: string): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await syncAccountNow(session.userId, accountId);
  refresh();
  if (!result.ok) return { ok: false, message: result.message };
  const { sync } = result;
  return {
    ok: sync.status === "succeeded",
    message:
      sync.status === "succeeded"
        ? `Sync complete — ${sync.fetched} threads checked, ${sync.upserted} updated.`
        : `Sync failed: ${sync.error ?? "unknown error"}. Will retry on the next refresh.`,
  };
}

export async function simulateIncomingAction(accountId: string): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await simulateIncomingForAccount(session.userId, accountId);
  refresh();
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, message: `Simulated incoming: "${result.subject}" from ${result.from}.` };
}

/* ─── Triage ──────────────────────────────────────────────────────────────── */

export async function markReadAction(conversationIds: string[], isRead: boolean): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  await setReadState(session.userId, conversationIds, isRead);
  refresh();
  return { ok: true };
}

export async function starAction(conversationId: string, isStarred: boolean): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  await setStarred(session.userId, conversationId, isStarred);
  refresh();
  return { ok: true };
}

export async function archiveAction(conversationIds: string[], archived: boolean): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const count = await setArchived(session.userId, conversationIds, archived);
  refresh();
  return { ok: true, message: count > 1 ? `${count} conversations ${archived ? "archived" : "restored"}.` : undefined };
}

export async function snoozeAction(conversationId: string, untilIso: string | null): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  await setSnoozed(session.userId, conversationId, untilIso ? new Date(untilIso) : null);
  refresh();
  return { ok: true, message: untilIso ? "Snoozed — it will resurface then." : "Snooze removed." };
}

export async function deleteConversationAction(conversationId: string): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await deleteConversation(session.userId, conversationId);
  refresh();
  return result.ok ? { ok: true, message: "Conversation deleted everywhere." } : { ok: false, message: result.message };
}

export async function priorityOverrideAction(
  conversationId: string,
  override: "boost" | "mute" | null,
): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  await setPriorityOverride(session.userId, conversationId, override);
  refresh();
  return { ok: true };
}

export async function markOpenedAction(conversationId: string): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  await markOpened(session.userId, conversationId);
  revalidatePath("/inbox");
  return { ok: true };
}

/* ─── Compose & drafts ────────────────────────────────────────────────────── */

export interface DraftActionInput {
  draftId?: string;
  conversationId?: string | null;
  replyToMessageId?: string | null;
  composeKind: ComposeKind;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyPlain: string;
  scheduledAtIso?: string | null;
}

export async function saveDraftAction(input: DraftActionInput): Promise<ActionResult<{ draftId: string }>> {
  const session = await guard();
  if ("error" in session) return session.error;
  const draftInput: DraftInput = {
    draftId: input.draftId,
    conversationId: input.conversationId ?? null,
    replyToMessageId: input.replyToMessageId ?? null,
    composeKind: input.composeKind,
    to: input.to,
    cc: input.cc,
    bcc: input.bcc,
    subject: input.subject,
    bodyPlain: input.bodyPlain,
    scheduledAt: input.scheduledAtIso ? new Date(input.scheduledAtIso) : null,
  };
  const result = await saveDraft(session.userId, draftInput);
  refresh();
  if (!result.ok) return { ok: false, message: result.message };
  return { ok: true, data: { draftId: result.data!.id }, message: input.scheduledAtIso ? "Scheduled." : "Draft saved." };
}

export async function sendDraftAction(draftId: string): Promise<
  ActionResult<{ conversationId: string | null; alreadySent: boolean }>
> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await sendDraft(session.userId, draftId);
  refresh();
  if (!result.ok) return { ok: false, message: result.message };
  return {
    ok: true,
    data: result.data ?? undefined,
    message: result.data?.alreadySent ? "Already sent — no duplicate was created." : "Sent.",
  };
}

export async function deleteDraftAction(draftId: string): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await deleteDraft(session.userId, draftId);
  refresh();
  return result.ok ? { ok: true, message: "Draft deleted." } : { ok: false, message: result.message };
}

/* ─── Follow-ups ──────────────────────────────────────────────────────────── */

export async function confirmFollowUpAction(followUpId: string): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await confirmFollowUp(session.userId, followUpId);
  refresh();
  return result.ok ? { ok: true, message: "Commitment confirmed." } : { ok: false, message: result.message };
}

export async function createFollowUpAction(input: {
  title: string;
  detail?: string | null;
  dueAtIso?: string | null;
  conversationId?: string | null;
}): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await createFollowUp(session.userId, {
    title: input.title,
    detail: input.detail ?? null,
    dueAt: input.dueAtIso ? new Date(input.dueAtIso) : null,
    conversationId: input.conversationId ?? null,
  });
  refresh();
  return result.ok ? { ok: true, message: "Follow-up created." } : { ok: false, message: result.message };
}

export async function updateFollowUpAction(
  followUpId: string,
  patch: {
    status?: "open" | "done" | "dismissed" | "snoozed";
    completionNotes?: string;
    snoozedUntilIso?: string | null;
    dueAtIso?: string | null;
  },
): Promise<ActionResult> {
  const session = await guard();
  if ("error" in session) return session.error;
  const result = await updateFollowUp(session.userId, followUpId, {
    status: patch.status,
    completionNotes: patch.completionNotes,
    snoozedUntil: patch.snoozedUntilIso ? new Date(patch.snoozedUntilIso) : null,
    dueAt: patch.dueAtIso ? new Date(patch.dueAtIso) : null,
  });
  refresh();
  return result.ok ? { ok: true, message: "Follow-up updated." } : { ok: false, message: result.message };
}
