"use client";

import Link from "next/link";
import { AtSign, MessageSquare, MessagesSquare } from "lucide-react";
import { useChat } from "@/components/communicate/chat-provider";

/** What is waiting in Communicate, inside the Inbox. The messages themselves stay where they are. */
export function WaitingInCommunicate({ itemClass }: { itemClass: string }) {
  const badge = useChat((chat) => chat.badge);
  const rows = [
    { href: "/communicate", label: "Unread chats", count: badge.unread, icon: MessageSquare },
    { href: "/communicate/mentions", label: "Mentions", count: badge.mentions, icon: AtSign },
    { href: "/communicate/threads", label: "Threads", count: badge.threads, icon: MessagesSquare },
  ];
  return (
    <>
      <h2 className="mt-6 pl-2.5 text-caption font-semibold text-subtle-foreground">Communicate</h2>
      <ul className="mt-1 space-y-0.5">
        {rows.map(({ href, label, count, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className={itemClass}>
              <Icon className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {count > 0 ? <span className="text-caption tabular-nums text-subtle-foreground">{count}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
