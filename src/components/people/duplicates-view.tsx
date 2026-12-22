"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Copy, History, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { ContactAvatar, relativeDay } from "./shared";

/**
 * Duplicate resolution — compare, confirm, merge, revert. Suggestions come
 * from exact normalized-name matches (never auto-merged); every merge is
 * snapshotted and reversible from the history list.
 */

interface SuggestionContact {
  id: string;
  name: string;
  emailAddress: string;
  title: string | null;
  organization: string | null;
  phone: string | null;
  location: string | null;
  avatarToken: string;
  lastInteractionAt: string | null;
  identityCount: number;
  noteCount: number;
  starred: boolean;
}

interface Suggestion {
  key: string;
  reason: string;
  contacts: SuggestionContact[];
}

interface MergePreviewData {
  survivor: { id: string; name: string; emailAddress: string };
  merged: { id: string; name: string; emailAddress: string };
  fields: { field: string; survivorValue: string; mergedValue: string; differs: boolean }[];
  identitiesToMove: { kind: string; value: string; label: string }[];
  tagsToAdd: string[];
  affiliationsToAdd: { organization: string; title: string; current: boolean }[];
  notesToMove: number;
}

interface HistoryEntry {
  id: string;
  survivorId: string;
  survivorName: string;
  mergedContactId: string;
  mergedName: string;
  mergedAt: string;
  reversedAt: string | null;
}

export function DuplicatesView({ onChanged }: { onChanged: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [suggestions, setSuggestions] = React.useState<Suggestion[]>([]);
  const [history, setHistory] = React.useState<HistoryEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [previewKey, setPreviewKey] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<MergePreviewData | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(() => {
    fetch("/api/people/merge")
      .then((r) => r.json())
      .then((data) => {
        if (!data.ok) return;
        setSuggestions(data.suggestions);
        setHistory(data.history);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  async function openPreview(survivor: SuggestionContact, merged: SuggestionContact) {
    const key = `${survivor.id}>${merged.id}`;
    setPreviewKey(key);
    setPreview(null);
    const data = await fetch("/api/people/merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", survivorId: survivor.id, mergedId: merged.id }),
    }).then((r) => r.json());
    if (data.ok) setPreview(data.preview as MergePreviewData);
  }

  async function executeMerge() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const data = await fetch("/api/people/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "execute", survivorId: preview.survivor.id, mergedId: preview.merged.id }),
      }).then((r) => r.json());
      if (data.ok) {
        toast({
          title: "Contacts merged",
          description: `${preview.merged.name} merged into ${preview.survivor.name}. Reversible from the history below.`,
          variant: "success",
        });
        setPreview(null);
        setPreviewKey(null);
        await load();
        onChanged();
        router.refresh();
      } else {
        toast({ title: "Merge failed", description: data.message, variant: "danger" });
      }
    } finally {
      setBusy(false);
    }
  }

  async function revert(mergeRecordId: string) {
    if (busy) return;
    setBusy(true);
    try {
      const data = await fetch("/api/people/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revert", mergeRecordId }),
      }).then((r) => r.json());
      if (data.ok) {
        toast({ title: "Merge reversed", description: "The merged contact was restored with its original details.", variant: "success" });
        await load();
        onChanged();
        router.refresh();
      } else {
        toast({ title: "Couldn't reverse", description: data.message, variant: "danger" });
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        {[1, 2].map((i) => (
          <Card key={i}>
            <CardContent className="pt-5 text-sm text-muted-foreground">Checking for duplicates…</CardContent>
          </Card>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3 rounded-xl border bg-surface px-4 py-3">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden="true" />
        <p className="text-sm leading-relaxed text-muted-foreground">
          Suggestions come from matching names — the same person often appears twice when email and calendar create separate
          records. Nothing merges automatically: you compare, you confirm, and every merge can be reversed.
        </p>
      </div>

      {suggestions.length === 0 ? (
        <EmptyState
          icon={Copy}
          title="No duplicates suggested"
          description="When two contacts share a name, they'll show up here for a side-by-side review."
        />
      ) : (
        <div className="space-y-5">
          {suggestions.map((suggestion) => {
            const [a, b] = suggestion.contacts;
            if (!a || !b) return null;
            const key = `${a.id}>${b.id}`;
            const swappedKey = `${b.id}>${a.id}`;
            const isPreviewOpen = previewKey === key || previewKey === swappedKey;
            return (
              <Card key={suggestion.key}>
                <CardContent className="pt-5">
                  <p className="text-xs font-medium text-muted-foreground">{suggestion.reason}</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                    <SuggestionPanel contact={a} />
                    <div className="flex justify-center">
                      <Button variant="outline" size="icon-sm" aria-label="Compare and merge" title="Compare and merge" onClick={() => void openPreview(a, b)}>
                        <ArrowRightLeft aria-hidden="true" />
                      </Button>
                    </div>
                    <SuggestionPanel contact={b} />
                  </div>
                  {isPreviewOpen && (
                    <div className="mt-4 rounded-lg border bg-surface p-4">
                      {!preview ? (
                        <p className="text-sm text-muted-foreground">Preparing the comparison…</p>
                      ) : (
                        <div>
                          <p className="text-sm font-medium text-foreground">
                            Merge <span className="text-muted-foreground">{preview.merged.name}</span> into{" "}
                            <span className="text-brand-700">{preview.survivor.name}</span>?
                          </p>
                          <table className="mt-3 w-full text-sm">
                            <thead>
                              <tr className="border-b text-left text-xs text-subtle-foreground">
                                <th className="pb-1.5 font-medium">Field</th>
                                <th className="pb-1.5 font-medium">Kept ({preview.survivor.name})</th>
                                <th className="pb-1.5 font-medium">From ({preview.merged.name})</th>
                              </tr>
                            </thead>
                            <tbody>
                              {preview.fields.map((field) => (
                                <tr key={field.field} className="border-b border-border/60 last:border-0">
                                  <td className="py-1.5 pr-3 text-xs font-medium text-muted-foreground">{field.field}</td>
                                  <td className={cn("py-1.5 pr-3", field.differs ? "font-medium text-foreground" : "text-muted-foreground")}>
                                    {field.survivorValue}
                                  </td>
                                  <td className={cn("py-1.5", field.differs ? "text-muted-foreground" : "text-subtle-foreground")}>
                                    {field.mergedValue}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
                            {preview.identitiesToMove.length > 0 && (
                              <li>
                                • {preview.identitiesToMove.length} additional identit{preview.identitiesToMove.length === 1 ? "y moves" : "ies move"} over:{" "}
                                {preview.identitiesToMove.map((i) => i.value).join(", ")}
                              </li>
                            )}
                            {preview.tagsToAdd.length > 0 && <li>• Tags added: {preview.tagsToAdd.join(", ")}</li>}
                            {preview.affiliationsToAdd.length > 0 && (
                              <li>
                                • Affiliations added:{" "}
                                {preview.affiliationsToAdd.map((a) => `${a.organization}${a.current ? "" : " (former)"}`).join(", ")}
                              </li>
                            )}
                            {preview.notesToMove > 0 && <li>• {preview.notesToMove} note{preview.notesToMove === 1 ? "" : "s"} carry over</li>}
                            <li>• The merged record is archived (not deleted) and can be restored from history.</li>
                          </ul>
                          <div className="mt-4 flex items-center gap-2">
                            <Button size="sm" onClick={() => void executeMerge()} disabled={busy}>
                              Confirm merge
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setPreviewKey(null)}>
                              Cancel
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => void openPreview(b, a)}>
                              Swap direction
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {history.length > 0 && (
        <Card>
          <CardContent className="pt-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <History className="size-4 text-muted-foreground" aria-hidden="true" />
              Merge history
            </h2>
            <ul className="mt-3 divide-y">
              {history.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">
                      <span className="text-muted-foreground">{entry.mergedName}</span>
                      <span className="mx-1.5 text-subtle-foreground">→</span>
                      <span className="font-medium text-foreground">{entry.survivorName}</span>
                    </p>
                    <p className="text-xs text-subtle-foreground">
                      {relativeDay(entry.mergedAt)}
                      {entry.reversedAt ? " · reversed" : ""}
                    </p>
                  </div>
                  {!entry.reversedAt ? (
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void revert(entry.id)}>
                      Reverse
                    </Button>
                  ) : (
                    <span className="text-xs text-subtle-foreground">Restored</span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function SuggestionPanel({ contact }: { contact: SuggestionContact }) {
  return (
    <div className="rounded-lg border bg-surface px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        <ContactAvatar name={contact.name} token={contact.avatarToken} size="sm" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{contact.name}</p>
          <p className="truncate text-xs text-subtle-foreground">{contact.emailAddress}</p>
        </div>
      </div>
      <dl className="mt-2 space-y-0.5 text-xs text-muted-foreground">
        {contact.title ? <div className="truncate">{contact.title}</div> : null}
        {contact.organization ? <div className="truncate">{contact.organization}</div> : null}
        <div>
          {contact.identityCount} identit{contact.identityCount === 1 ? "y" : "ies"} · {contact.noteCount} note
          {contact.noteCount === 1 ? "" : "s"} · {contact.lastInteractionAt ? `last contact ${relativeDay(contact.lastInteractionAt)}` : "no interaction yet"}
        </div>
      </dl>
    </div>
  );
}
