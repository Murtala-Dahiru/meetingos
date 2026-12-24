import { randomUUID } from "node:crypto";
import type {
  AdapterAccountContext,
  AdapterAttachment,
  AdapterChangeBatch,
  AdapterSendInput,
  AdapterSendResult,
  AdapterThread,
  EmailProviderAdapter,
} from "@/lib/inbox/providers/types";
import {
  INCOMING_TEMPLATES,
  materializeDevMailbox,
} from "@/lib/inbox/providers/dev/fixtures";
import {
  appendRemoteThread,
  loadDevRemote,
  saveDevRemote,
} from "@/lib/inbox/providers/dev/remote";

/**
 * The Development mailbox adapter (Part 3.1).
 *
 * Implements the full provider contract against the local "remote" store, so
 * the sync engine, threading, drafts, and sending run through exactly the
 * pipeline Gmail and Outlook will use. All content in this mailbox is
 * labeled sample data.
 */

function devAttachments(input: AdapterSendInput): AdapterAttachment[] {
  return (input.attachments ?? []).map((attachment) => ({
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    contentBase64: attachment.content.toString("base64"),
    isInline: false,
  }));
}

/** Threads as a provider sends them: files are named, their content is fetched on request. */
const listed = (thread: AdapterThread): AdapterThread => ({
  ...thread,
  messages: thread.messages.map((message) => ({
    ...message,
    attachments: message.attachments?.map(({ contentBase64, ...attachment }, index) => ({
      ...attachment,
      externalId: String(index),
      sizeBytes: Buffer.byteLength(contentBase64 ?? "", "base64"),
    })),
  })),
});

export const devAdapter: EmailProviderAdapter = {
  id: "dev",
  capabilities: { star: true, archive: true, snooze: true, pushState: false },

  async listThreads(account, cursor): Promise<AdapterChangeBatch> {
    const state = await loadDevRemote({
      connectedAccountId: account.connectedAccountId,
      owner: { name: account.displayName, email: account.emailAddress },
    });

    const sinceRevision = cursor === null ? 0 : Number.parseInt(cursor, 10);
    const threads =
      Number.isNaN(sinceRevision) || cursor === null
        ? state.threads
        : state.threads.filter((thread) => (thread.revision ?? 0) > sinceRevision);

    return {
      threads: threads.map(listed),
      removedExternalIds: [],
      nextCursor: null,
      hasMore: false,
      syncedCursor: String(state.revision),
    };
  },

  async getThread(account, threadExternalId) {
    const state = await loadDevRemote({
      connectedAccountId: account.connectedAccountId,
      owner: { name: account.displayName, email: account.emailAddress },
    });
    const thread = state.threads.find((item) => item.externalId === threadExternalId);
    return thread ? listed(thread) : null;
  },

  async fetchAttachment(account, messageExternalId, attachmentExternalId) {
    const state = await loadDevRemote({
      connectedAccountId: account.connectedAccountId,
      owner: { name: account.displayName, email: account.emailAddress },
    });
    const message = state.threads.flatMap((thread) => thread.messages).find((item) => item.externalId === messageExternalId);
    const content = message?.attachments?.[Number(attachmentExternalId)]?.contentBase64;
    if (content === undefined) throw new Error("Attachment not found on the dev remote");
    return Buffer.from(content, "base64");
  },

  async findSent(account, messageIdHeader) {
    const state = await loadDevRemote({
      connectedAccountId: account.connectedAccountId,
      owner: { name: account.displayName, email: account.emailAddress },
    });
    for (const thread of state.threads) {
      const message = thread.messages.find((item) => item.headerMessageId === messageIdHeader);
      if (message) {
        return { externalId: message.externalId, threadExternalId: thread.externalId, sentAt: message.sentAt };
      }
    }
    return null;
  },

  async send(account, input): Promise<AdapterSendResult> {
    const sentAt = new Date().toISOString();
    const owner = { name: account.displayName, email: account.emailAddress };
    const externalId = `dev-msg-out-${randomUUID()}`;

    let threadExternalId = input.threadExternalId ?? null;
    let thread: AdapterThread;

    if (threadExternalId) {
      const state = await loadDevRemote({
        connectedAccountId: account.connectedAccountId,
        owner,
      });
      const existing = state.threads.find((item) => item.externalId === threadExternalId);
      if (!existing) {
        throw new Error("Thread not found on the dev remote");
      }
      existing.messages.push({
        externalId,
        headerMessageId: input.messageIdHeader,
        inReplyToHeader: input.inReplyToHeader,
        sentAt,
        from: owner,
        to: input.to,
        cc: input.cc,
        subject: input.subject,
        bodyPlain: input.bodyPlain,
        snippet: input.bodyPlain.replace(/\s+/g, " ").trim().slice(0, 180),
        attachments: devAttachments(input),
      });
      await appendRemoteThread(account.connectedAccountId, existing, { mode: "append-message" });
      thread = existing;
    } else {
      threadExternalId = `dev-thread-out-${randomUUID()}`;
      thread = {
        externalId: threadExternalId,
        subject: input.subject,
        folder: "sent",
        counterparty: input.to[0] ?? owner,
        messages: [
          {
            externalId,
            headerMessageId: input.messageIdHeader,
            sentAt,
            from: owner,
            to: input.to,
            cc: input.cc,
            subject: input.subject,
            bodyPlain: input.bodyPlain,
            snippet: input.bodyPlain.replace(/\s+/g, " ").trim().slice(0, 180),
            attachments: devAttachments(input),
          },
        ],
        version: "1",
        revision: 1,
      };
      await appendRemoteThread(account.connectedAccountId, thread, { mode: "new-thread" });
    }

    return { externalId, threadExternalId, sentAt };
  },

  async removeThread(account, threadExternalId): Promise<void> {
    const state = await loadDevRemote({
      connectedAccountId: account.connectedAccountId,
      owner: { name: account.displayName, email: account.emailAddress },
    });
    state.threads = state.threads.filter((thread) => thread.externalId !== threadExternalId);
    state.revision += 1;
    await saveDevRemote(account.connectedAccountId, state);
  },
};

/**
 * Development tool: simulates a new incoming message from the template pool
 * (round-robin) so incremental synchronization can be observed end-to-end.
 * Clearly exposed as a development-only affordance in the UI.
 */
export async function simulateDevIncoming(
  account: AdapterAccountContext,
): Promise<{ subject: string; from: string }> {
  const state = await loadDevRemote({
    connectedAccountId: account.connectedAccountId,
    owner: { name: account.displayName, email: account.emailAddress },
  });

  const template = INCOMING_TEMPLATES[state.nextTemplate % INCOMING_TEMPLATES.length]!;
  state.nextTemplate = (state.nextTemplate + 1) % INCOMING_TEMPLATES.length;
  state.revision += 1;

  // Append to an existing thread when one shares the subject prefix.
  const existing = state.threads.find(
    (thread) =>
      thread.folder === "inbox" &&
      thread.counterparty.email === template.from.email &&
      thread.subject === template.subject.replace(/^Re: /, ""),
  );

  const sentAt = new Date().toISOString();
  const externalId = `dev-msg-in-${randomUUID()}`;

  if (existing) {
    existing.messages.push({
      externalId,
      headerMessageId: `<${externalId}@dev.meetingos.local>`,
      sentAt,
      from: template.from,
      to: [{ name: account.displayName, email: account.emailAddress }],
      subject: existing.subject,
      bodyPlain: template.bodyPlain,
      snippet: template.bodyPlain.replace(/\s+/g, " ").trim().slice(0, 180),
    });
    existing.revision = state.revision;
    existing.version = String(state.revision);
  } else {
    state.threads.push({
      externalId: `dev-thread-in-${randomUUID()}`,
      subject: template.subject,
      folder: "inbox",
      counterparty: template.from,
      messages: [
        {
          externalId,
          headerMessageId: `<${externalId}@dev.meetingos.local>`,
          sentAt,
          from: template.from,
          to: [{ name: account.displayName, email: account.emailAddress }],
          subject: template.subject,
          bodyPlain: template.bodyPlain,
          snippet: template.bodyPlain.replace(/\s+/g, " ").trim().slice(0, 180),
        },
      ],
      version: String(state.revision),
      revision: state.revision,
    });
  }

  await saveDevRemote(account.connectedAccountId, state);
  return { subject: template.subject, from: template.from.name };
}

/** Seed states declared by the fixtures (read/star/archived/snoozed). */
export async function loadDevSeeds(
  account: AdapterAccountContext,
): Promise<Record<string, { isRead: boolean; isStarred: boolean; isArchived: boolean; snoozedUntilOffsetMinutes: number | null }>> {
  const owner = { name: account.displayName, email: account.emailAddress };
  const mailbox = materializeDevMailbox(owner, new Date());
  // Re-derive seeds from the fixture table — keys match thread external ids.
  const seeds = mailbox.seeds;
  const result: Record<string, { isRead: boolean; isStarred: boolean; isArchived: boolean; snoozedUntilOffsetMinutes: number | null }> = {};
  for (const fixtureKey of Object.keys(seeds)) {
    result[`dev-thread-${fixtureKey}`] = seeds[fixtureKey]!;
  }
  return result;
}
