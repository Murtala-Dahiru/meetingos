"use client";

import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { useWatch } from "@/components/communicate/chat-provider";
import { ConversationMark, conversationHref, nameOfConversation } from "@/components/communicate/shared";
import { SectionTitle } from "@/components/app/page-header";
import { Person } from "@/components/home/person";
import { CoverLink, HomePart, RowsSkeleton, plural, rowHover, rowSpace, textLink } from "@/components/home/shared";
import { useHome } from "@/components/home/use-home";
import { Avatar } from "@/components/ui/avatar";
import type { MessageRow, MessagesPart } from "@/lib/home/model";
import { cn } from "@/lib/utils";

/** Conversations and mail together, people before volume. Reading and answering happen where they live. */
export function MessagesSection({ className, onMessage }: { className?: string; onMessage: () => void }) {
  return (
    <HomePart name="messages" title="Messages" className={className} fallback={<RowsSkeleton title="Messages" rows={4} className={className} />}>
      {(messages) => <Messages messages={messages} className={className} onMessage={onMessage} />}
    </HomePart>
  );
}

function Messages({ messages, className, onMessage }: { messages: MessagesPart; className?: string; onMessage: () => void }) {
  const { rows, chatUnread, mailUnread, mailConnected, mailProblem } = messages;
  useWatch(rows.flatMap((row) => (row.source === "chat" && row.kind === "direct" && row.people[0] ? [row.people[0].id] : [])));
  const links = "underline decoration-border-strong underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground";
  return (
    <section id="messages" aria-labelledby="messages-title" className={className}>
      <SectionTitle id="messages-title" title="Messages" />
      <p className="pt-2 text-[13px] leading-5 text-muted-foreground">
        {chatUnread + mailUnread === 0 ? (
          "You’ve read everything."
        ) : (
          <>
            {chatUnread > 0 ? (
              <Link href="/communicate" className={links}>
                {plural(chatUnread, "conversation")}
              </Link>
            ) : null}
            {chatUnread > 0 && mailUnread > 0 ? " and " : null}
            {mailUnread > 0 ? (
              <Link href="/inbox?view=unread" className={links}>
                {plural(mailUnread, "email")}
              </Link>
            ) : null}{" "}
            unread.
          </>
        )}
      </p>
      {rows.length > 0 ? (
        <ul className="-mx-3 pt-1">
          {rows.map((row) => (
            <Row key={`${row.source}:${row.id}`} row={row} />
          ))}
        </ul>
      ) : (
        <p className="py-2 text-body text-muted-foreground">
          Nothing recent.{" "}
          <button type="button" onClick={onMessage} className={textLink}>
            Write to someone
          </button>
          {mailConnected ? "." : null}
          {!mailConnected ? (
            <>
              {" "}
              or{" "}
              <Link href="/settings/integrations" className={textLink}>
                connect your mail
              </Link>
              .
            </>
          ) : null}
        </p>
      )}
      {mailProblem ? (
        <p className="mt-2 flex items-start gap-2 text-[13px] leading-5 text-warning-700">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          <span className="min-w-0 break-words">
            {mailProblem} stopped syncing.{" "}
            <Link href="/settings/integrations" className="font-medium underline underline-offset-4">
              Reconnect
            </Link>
          </span>
        </p>
      ) : null}
    </section>
  );
}

function Row({ row }: { row: MessageRow }) {
  const { clock } = useHome();
  const unread = row.source === "chat" ? row.unread > 0 : row.unread;
  const quiet = row.source === "chat" && row.quiet;
  const title = row.source === "chat" ? nameOfConversation(row) : row.sender;
  const other = row.source === "chat" && row.kind === "direct" ? row.people[0] : undefined;
  const line = row.source === "mail" ? row.subject : row.kind === "direct" && row.sender !== "You" ? row.preview : `${row.sender}: ${row.preview}`;
  return (
    <li className={cn(rowHover, rowSpace, "flex items-center gap-3")}>
      {other ? (
        <Person person={`u_${other.id}`} name={other.name} className="relative z-10 flex shrink-0 rounded-full">
          <ConversationMark item={{ ...row, people: row.source === "chat" ? row.people : [] } as Parameters<typeof ConversationMark>[0]["item"]} />
        </Person>
      ) : row.source === "chat" ? (
        <ConversationMark item={row} />
      ) : (
        <Avatar name={row.sender} aria-hidden="true" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <CoverLink
            href={row.source === "chat" ? conversationHref(row.id) : `/inbox?conversation=${row.id}`}
            className={cn("min-w-0 truncate text-body", unread && !quiet ? "font-semibold text-foreground" : "font-medium text-foreground")}
          >
            {title}
          </CoverLink>
          <time dateTime={row.at} className="shrink-0 text-caption tabular-nums text-muted-foreground">
            {clock.brief(row.at)}
          </time>
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className={cn("min-w-0 truncate text-[13px] leading-5", unread && !quiet ? "text-foreground" : "text-muted-foreground")}>
            {row.source === "mail" ? <span className="sr-only">Email, </span> : null}
            {line}
          </p>
          {unread ? (
            row.source === "chat" ? (
              <span className={cn("shrink-0 rounded-full px-1.5 text-2xs font-semibold tabular-nums", quiet ? "bg-surface-strong text-muted-foreground" : "bg-brand-600 text-white")}>
                {row.unread > 99 ? "99+" : row.unread}
                <span className="sr-only"> unread</span>
              </span>
            ) : (
              <span className="size-2 shrink-0 rounded-full bg-brand-600">
                <span className="sr-only">Unread</span>
              </span>
            )
          ) : null}
        </div>
      </div>
    </li>
  );
}
