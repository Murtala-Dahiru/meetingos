import type { Metadata } from "next";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";
import { isInboxViewId, type InboxViewId } from "@/lib/inbox/model";
import { providerRegistrations } from "@/lib/inbox/providers/registry";
import { parseDay } from "@/lib/inbox/search";
import { llmAvailable } from "@/lib/server/inbox/ai/engine";
import { getConversationDetail, getDraft, getInboxData } from "@/lib/server/inbox/queries";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = {
  title: "Inbox",
  description: "Your connected mailboxes in one place.",
};

/**
 * Inbox. The page only reads: syncing and scheduled sending run through
 * /api/inbox/refresh, so a slow mail provider never delays rendering.
 */

type SearchParams = Partial<
  Record<
    // "conversation", "draft" and "followUp" are deep links from other modules.
    | "view" | "c" | "conversation" | "draft" | "followUp" | "q" | "account"
    | "att" | "unread" | "starred" | "from" | "to" | "person" | "page" | "compose" | "label",
    string | string[]
  >
>;

export default async function InboxPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const get = (key: keyof SearchParams) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value) || null;
  };
  const user = await getSessionUser();

  const requestedView = get("view");
  const view: InboxViewId = get("followUp")
    ? "follow-ups"
    : requestedView && isInboxViewId(requestedView)
      ? requestedView
      : get("draft")
        ? "drafts"
        : "all";
  const conversationId = get("c") ?? get("conversation");
  const draftId = get("draft");
  // With "compose", "to" is a recipient, not a date.
  const composing = get("compose") === "1";
  const searchState = {
    q: get("q") ?? "",
    accountId: get("account"),
    hasAttachment: get("att") === "1",
    unreadOnly: get("unread") === "1",
    starredOnly: get("starred") === "1",
    from: get("from"),
    to: composing ? null : get("to"),
    person: get("person"),
    label: get("label"),
  };

  const [data, selected, openDraft, aiEnabled] = user
    ? await Promise.all([
        getInboxData(user.id, {
          view,
          ...searchState,
          contactEmail: searchState.person,
          from: searchState.from ? parseDay(searchState.from) : null,
          to: searchState.to ? parseDay(searchState.to) : null,
          page: Number.parseInt(get("page") ?? "1", 10) || 1,
        }),
        conversationId ? getConversationDetail(user.id, conversationId) : null,
        draftId ? getDraft(user.id, draftId) : null,
        llmAvailable(),
      ])
    : [null, null, null, false];

  return (
    <InboxWorkspace
      data={data}
      view={view}
      searchState={searchState}
      selected={selected}
      requestedConversationId={conversationId}
      openDraft={openDraft}
      providers={providerRegistrations()}
      aiEnabled={aiEnabled}
      backgroundSending={Boolean(process.env.CRON_SECRET)}
    />
  );
}
