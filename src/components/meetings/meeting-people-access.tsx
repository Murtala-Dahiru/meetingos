"use client";

import * as React from "react";
import { Check, Link2, Loader2, UserMinus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { copyWhenReady, type LinkAnswer } from "@/lib/meetings/share";

interface Invited {
  email: string;
  name: string;
  from: "calendar" | "link";
  rsvp: string;
  hasLink: boolean;
}
interface Came {
  id: string;
  name: string;
  role: string;
  state: "here" | "left" | "removed";
}
interface Lists {
  path: string;
  invited: Invited[];
  came: Came[];
}

const ANSWER: Record<string, string> = { accepted: "Coming", declined: "Not coming", tentative: "Maybe" };
const ROLE: Record<string, string> = { host: "Host", cohost: "Co-host", guest: "Guest" };
const STATE = { here: "In the meeting", left: "Left", removed: "Removed" };

/** The link of a meeting, who was invited to it, and who came. For its hosts. */
export function MeetingPeopleAccess({ meetingId, invitedOnly }: { meetingId: string; invitedOnly: boolean }) {
  const [lists, setLists] = React.useState<Lists | null>(null);
  const [email, setEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [resetting, setResetting] = React.useState(false);
  const url = `/api/meetings/${meetingId}/access`;

  const load = React.useCallback(async () => {
    const response = await fetch(`${url}?people=1`, { cache: "no-store" }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as ({ ok: boolean; message?: string } & Lists) | null;
    if (data?.ok) setLists({ path: data.path, invited: data.invited, came: data.came });
    else setStatus({ tone: "error", text: data?.message ?? "The link couldn't be loaded. Close this and try again." });
  }, [url]);
  React.useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(first);
  }, [load]);

  async function send(body: object): Promise<LinkAnswer> {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok: boolean; path: string | null; message?: string } | null;
    if (!data?.ok) return { ok: false, message: data?.message ?? "That didn't work. Check your connection." };
    return { ok: true, url: `${window.location.origin}${data.path ?? ""}` };
  }
  async function copy(key: string, text: Promise<LinkAnswer>, done: string) {
    setStatus(null);
    const problem = await copyWhenReady(text);
    if (problem) return setStatus({ tone: "error", text: problem });
    setCopied(key);
    setStatus({ tone: "ok", text: done });
    window.setTimeout(() => setCopied((now) => (now === key ? null : now)), 2500);
  }
  const personal = (address: string) => copy(address, send({ action: "invite", email: address }), `The link for ${address} is copied. Send it only to them.`).then(load);

  if (!lists) {
    return status ? (
      <p role="alert" className="text-sm text-danger-700">{status.text}</p>
    ) : (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Loading the link…</p>
    );
  }
  const address = typeof window === "undefined" ? "" : `${window.location.host}${lists.path}`;
  return (
    <div className="space-y-5">
      <section aria-labelledby="access-link" className="space-y-2">
        <h3 id="access-link" className="text-sm font-semibold">Meeting link</h3>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate rounded-lg bg-surface px-3 py-2 text-[13px]" title={address}>{address}</p>
          <Button type="button" onClick={() => void copy("shared", Promise.resolve({ ok: true, url: `${window.location.origin}${lists.path}` }), "The link is copied.")}>
            {copied === "shared" ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />} {copied === "shared" ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {invitedOnly ? "For invited people who sign in. " : "Opens in any browser, without an account or an app. "}
          <button type="button" onClick={() => setResetting(true)} className="font-medium text-foreground underline underline-offset-2">Replace this link</button>
        </p>
      </section>

      <section aria-labelledby="access-invited" className="space-y-2">
        <h3 id="access-invited" className="text-sm font-semibold">Invited{lists.invited.length ? ` (${lists.invited.length})` : ""}</h3>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const wanted = email.trim().toLowerCase();
            if (!wanted || busy) return;
            setBusy(true);
            void personal(wanted).then(() => {
              setBusy(false);
              setEmail("");
            });
          }}
        >
          <Input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} aria-label="Email of the person to invite" placeholder="name@company.com" maxLength={254} />
          <Button type="submit" variant="outline" disabled={busy || !email.trim()}>{busy ? "Inviting…" : "Invite and copy link"}</Button>
        </form>
        {lists.invited.length > 0 ? (
          <ul className="max-h-52 divide-y overflow-y-auto rounded-lg border">
            {lists.invited.map((person) => (
              <li key={person.email} className="flex min-h-12 items-center gap-2 px-3 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{person.name || person.email}</p>
                  <p className="truncate text-xs text-muted-foreground">{[person.name && person.name !== person.email ? person.email : null, ANSWER[person.rsvp] ?? "No answer yet"].filter(Boolean).join(" · ")}</p>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => void personal(person.email)} aria-label={`Copy the link for ${person.name || person.email}`}>
                  {copied === person.email ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />} {copied === person.email ? "Copied" : "Their link"}
                </Button>
                {person.from === "link" || person.hasLink ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    title={person.from === "link" ? "Withdraw the invitation" : "Withdraw their link"}
                    aria-label={`${person.from === "link" ? "Withdraw the invitation of" : "Withdraw the link of"} ${person.name || person.email}`}
                    onClick={() =>
                      void send({ action: "uninvite", email: person.email }).then((answer) => {
                        setStatus(answer.ok ? { tone: "ok", text: person.from === "link" ? `${person.email} is no longer invited.` : `The link of ${person.email} no longer works. They are still on the calendar invitation.` } : { tone: "error", text: answer.message });
                        return load();
                      })
                    }
                  >
                    <UserMinus aria-hidden="true" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Nobody yet. Each invited person gets a link of their own, which you can withdraw. MeetingOS copies it, you send it.</p>
        )}
      </section>

      {lists.came.length > 0 ? (
        <section aria-labelledby="access-came" className="space-y-2">
          <h3 id="access-came" className="text-sm font-semibold">Came ({lists.came.length})</h3>
          <ul className="max-h-40 divide-y overflow-y-auto rounded-lg border">
            {lists.came.map((person) => (
              <li key={person.id} className="flex min-h-10 items-center justify-between gap-3 px-3 py-1.5 text-sm">
                <span className="min-w-0 truncate font-medium">{person.name}{ROLE[person.role] ? <span className="font-normal text-muted-foreground"> · {ROLE[person.role]}</span> : null}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{STATE[person.state]}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p role={status?.tone === "error" ? "alert" : "status"} className={status?.tone === "error" ? "text-sm text-danger-700" : "text-sm text-muted-foreground"}>{status?.text}</p>
      <ConfirmDialog
        open={resetting}
        onOpenChange={setResetting}
        title="Replace the meeting link?"
        description="The current link stops working at once, also where you already sent it. People in the meeting stay. Links made for one invited person keep working."
        confirmLabel="Replace the link"
        tone="danger"
        onConfirm={() => {
          setResetting(false);
          void send({ action: "reset-link" }).then((answer) => {
            setStatus(answer.ok ? { tone: "ok", text: "The meeting has a new link. Copy it and send it to the people who should come." } : { tone: "error", text: answer.message });
            return load();
          });
        }}
      />
    </div>
  );
}
