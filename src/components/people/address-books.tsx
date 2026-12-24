"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BookUser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { AddressBookView } from "@/lib/server/people/address-books";
import { Day, Section, send } from "./shared";

const RESULT: Record<string, string> = {
  connected: "is connected. Nothing has been imported yet.",
  denied: "wasn't connected, because access wasn't allowed.",
  permissions: "wasn't connected. It needs permission to read your contacts.",
  expired: "wasn't connected, because the sign-in took too long. Try again.",
  failed: "couldn't be connected. Try again in a few minutes.",
};

/** Google and Outlook address books: connect, read for the preview, disconnect. */
export function AddressBooks({ books, connection, disabled, onRead }: { books: AddressBookView[]; connection: { result: string; provider: string | null } | null; disabled: boolean; onRead: (book: AddressBookView, csv: string) => void }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [leaving, setLeaving] = React.useState<AddressBookView | null>(null);
  const answered = connection && RESULT[connection.result] ? `${books.find((book) => book.id === connection.provider)?.name ?? "The address book"} ${RESULT[connection.result]}` : null;

  async function run<T extends object>(book: AddressBookView, action: "connect" | "read" | "disconnect"): Promise<T | null> {
    setBusy(`${action}:${book.id}`);
    setError(null);
    setNotice(null);
    const result = await send<T>("/api/people/address-books", { body: { action, provider: book.id } });
    if (!result.ok) {
      setError(result.message);
      router.refresh();
    }
    if (action !== "connect" || !result.ok) setBusy(null);
    return result.ok ? result : null;
  }
  async function connect(book: AddressBookView) {
    const started = await run<{ url: string }>(book, "connect");
    if (started) window.location.assign(started.url);
  }
  async function read(book: AddressBookView) {
    const found = await run<{ csv: string; total: number; more: boolean }>(book, "read");
    if (!found) return;
    if (found.total === 0) return setNotice(`${book.name} has no contacts.`);
    if (found.more) setNotice("Your address book has more than 2,000 contacts. The first 2,000 by name are shown.");
    onRead(book, found.csv);
  }

  return (
    <Section title="Address books" className="mt-9">
      {answered ? <p role="status" className="pt-3 text-[13px] text-foreground">{answered}</p> : null}
      <ul className="divide-y">
        {books.map((book) => (
          <li key={book.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <BookUser className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
            <div className="min-w-0 flex-1 basis-48">
              <p className="text-body font-medium text-foreground">{book.name}</p>
              <p className="break-words text-[13px] text-muted-foreground">
                {book.status === "connected" ? <>{book.emailAddress}{book.lastImportAt ? <>, last import <Day iso={book.lastImportAt} /></> : null}</> : book.status === "needs-reconnect" ? `${book.emailAddress} has to be connected again` : book.available ? "MeetingOS only reads your contacts, when you ask it to" : "Not available yet. An administrator has to set it up first. You can import a file instead."}
              </p>
            </div>
            <div className="flex gap-2">
              {book.status === "connected" ? <Button size="sm" variant="outline" loading={busy === `read:${book.id}`} disabled={disabled || busy !== null} onClick={() => void read(book)}>Read contacts</Button> : book.available ? <Button size="sm" variant="outline" loading={busy === `connect:${book.id}`} disabled={disabled || busy !== null} onClick={() => void connect(book)}>{book.status === "none" ? "Connect" : "Connect again"}</Button> : null}
              {book.status !== "none" ? <Button size="sm" variant="ghost" disabled={disabled || busy !== null} onClick={() => setLeaving(book)}>Disconnect</Button> : null}
            </div>
          </li>
        ))}
      </ul>
      {notice ? <p role="status" className="text-[13px] text-muted-foreground">{notice}</p> : null}
      {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => (open ? undefined : setLeaving(null))}
        title={`Disconnect ${leaving?.name}?`}
        description="MeetingOS deletes its access. People you imported stay in MeetingOS, and your address book isn't changed."
        confirmLabel="Disconnect"
        loading={busy?.startsWith("disconnect") ?? false}
        onConfirm={() => void run(leaving!, "disconnect").then(() => { setLeaving(null); router.refresh(); })}
      />
    </Section>
  );
}
