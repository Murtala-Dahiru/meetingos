import type { Metadata } from "next";
import {
  getSessionUser,
  type SessionUser,
} from "@/lib/server/session";
import { getInboxData, getConversationDetail } from "@/lib/server/inbox/queries";
import { dispatchDueScheduledDrafts } from "@/lib/server/inbox/operations";
import { maybeSyncStaleAccounts } from "@/lib/server/inbox/sync";
import { providerRegistrations } from "@/lib/inbox/providers/registry";
import { isInboxViewId, type InboxViewId } from "@/lib/inbox/model";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";

export const metadata: Metadata = {
  title: "Inbox",
  description: "Every conversation — email, chat, and follow-ups — in one triage queue.",
};

/**
 * Universal Inbox (Phase 2). Server side: session, due scheduled drafts,
 * activity-triggered reconciliation, then one data pass for the whole
 * workspace. All interaction lives in the client tree below.
 */

interface SearchParams {
  view?: string | string[];
  c?: string | string[];
  q?: string | string[];
  account?: string | string[];
  att?: string | string[];
  unread?: string | string[];
  starred?: string | string[];
  from?: string | string[];
  to?: string | string[];
  page?: string | string[];
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const user = await getSessionUser();

  const viewParam = first(params.view);
  const view: InboxViewId = viewParam && isInboxViewId(viewParam) ? viewParam : "all";
  const q = first(params.q) ?? "";
  const accountId = first(params.account) ?? null;
  const conversationId = first(params.c) ?? null;
  const page = Math.max(1, Number.parseInt(first(params.page) ?? "1", 10) || 1);
  const from = first(params.from) ? new Date(`${first(params.from)}T00:00:00`) : null;
  const to = first(params.to) ? new Date(`${first(params.to)}T23:59:59`) : null;

  let data = null;
  let selected = null;

  if (user) {
    await dispatchDueScheduledDrafts(user.id);
    await maybeSyncStaleAccounts(user.id);

    data = await getInboxData(user.id, {
      view,
      accountId,
      q: q || null,
      hasAttachment: first(params.att) === "1",
      unreadOnly: first(params.unread) === "1",
      starredOnly: first(params.starred) === "1",
      from,
      to,
      page,
    });

    if (conversationId) {
      selected = await getConversationDetail(user.id, conversationId);
    }
  }

  const providers = providerRegistrations();

  return (
    <InboxWorkspace
      user={(user as SessionUser | null) ?? null}
      view={view}
      searchState={{
        q,
        accountId,
        hasAttachment: first(params.att) === "1",
        unreadOnly: first(params.unread) === "1",
        starredOnly: first(params.starred) === "1",
        from: first(params.from) ?? null,
        to: first(params.to) ?? null,
      }}
      page={page}
      data={data}
      selected={selected}
      requestedConversationId={conversationId}
      providers={providers}
    />
  );
}
