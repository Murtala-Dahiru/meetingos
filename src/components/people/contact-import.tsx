"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, FileUp, Info, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { PageContainer, PageHeader } from "@/components/app/page-header";

/**
 * CSV contact import — the full workflow: file selection, field mapping,
 * validation, duplicate detection, preview, confirmation, result. Nothing
 * is silently overwritten: existing contacts appear as update candidates and
 * are only touched in the explicit "new and update" mode.
 */

interface PlanRow {
  rowNumber: number;
  name: string;
  email: string;
  status: "valid-new" | "valid-update" | "invalid" | "duplicate-in-file";
  issue?: string;
}

const STATUS_LABELS: Record<PlanRow["status"], string> = {
  "valid-new": "New contact",
  "valid-update": "Exists — update",
  invalid: "Invalid",
  "duplicate-in-file": "Duplicate in file",
};

const STATUS_CLASSES: Record<PlanRow["status"], string> = {
  "valid-new": "border-emerald-200 bg-emerald-50 text-emerald-700",
  "valid-update": "border-amber-200 bg-amber-50 text-amber-700",
  invalid: "border-danger-200 bg-danger-50 text-danger-700",
  "duplicate-in-file": "border-border bg-surface text-muted-foreground",
};

export function ContactImport() {
  const router = useRouter();
  const { toast } = useToast();
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [csv, setCsv] = React.useState<string | null>(null);
  const [fileName, setFileName] = React.useState<string>("");
  const [headers, setHeaders] = React.useState<string[]>([]);
  const [mapping, setMapping] = React.useState({ name: "", email: "", title: "", organization: "", phone: "", location: "" });
  const [rows, setRows] = React.useState<PlanRow[] | null>(null);
  const [summary, setSummary] = React.useState<{ total: number; new: number; updates: number; invalid: number; inFileDuplicates: number } | null>(null);
  const [mode, setMode] = React.useState<"new-only" | "new-and-update">("new-only");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ created: number; updated: number; restored: number; skipped: number; organizationsCreated: number } | null>(null);

  function readFile(file: File) {
    if (file.size > 2_000_000) {
      toast({ title: "File too large", description: "Keep imports under 2 MB (about 500 rows).", variant: "danger" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      setCsv(text);
      setFileName(file.name);
      setRows(null);
      setSummary(null);
      setResult(null);
      // Pre-map by header names (case-insensitive common guesses).
      const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
      const found = firstLine.split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
      const guess = (candidates: string[]) => candidates.find((c) => found.some((h) => h.toLowerCase() === c)) ?? "";
      setMapping({
        name: guess(["name", "full name", "first name"]),
        email: guess(["email", "email address", "e-mail"]),
        title: guess(["title", "job title", "role"]),
        organization: guess(["organization", "company", "organisation"]),
        phone: guess(["phone", "phone number", "mobile"]),
        location: guess(["location", "city"]),
      });
      setHeaders(found);
    };
    reader.readAsText(file);
  }

  async function plan() {
    if (!csv || busy) return;
    setBusy(true);
    try {
      const data = await fetch("/api/people/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "plan", csv, mapping }),
      }).then((r) => r.json());
      if (!data.ok) {
        toast({ title: "Import check failed", description: data.message, variant: "danger" });
        return;
      }
      setRows(data.rows);
      setSummary(data.summary);
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!csv || busy) return;
    setBusy(true);
    try {
      const data = await fetch("/api/people/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "commit", csv, mapping, mode }),
      }).then((r) => r.json());
      if (!data.ok) {
        toast({ title: "Import failed", description: data.message, variant: "danger" });
        return;
      }
      setResult(data.result);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title="Import contacts"
        description="Bring people in from a CSV — map fields, review duplicates, confirm. Nothing is overwritten silently."
        actions={
          <Button variant="outline" size="sm" onClick={() => router.push("/people")}>
            <ArrowLeft aria-hidden="true" />
            Back to People
          </Button>
        }
      />

      {result ? (
        <Card className="mt-8 max-w-xl">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700">
                <Check className="size-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-foreground">Import complete</p>
                <p className="text-xs text-muted-foreground">{fileName}</p>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <ResultStat label="Created" value={result.created} />
              <ResultStat label="Updated" value={result.updated} />
              <ResultStat label="Restored from archive" value={result.restored} />
              <ResultStat label="Skipped" value={result.skipped} />
              <ResultStat label="Organizations added" value={result.organizationsCreated} />
            </dl>
            <div className="mt-5 flex gap-2">
              <Button size="sm" onClick={() => router.push("/people?tab=directory")}>
                View directory
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setResult(null);
                  setRows(null);
                  setSummary(null);
                  setCsv(null);
                  setFileName("");
                }}
              >
                Import another file
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="mt-8 max-w-3xl space-y-6">
          {/* Step 1 — file */}
          <Card>
            <CardContent className="pt-5">
              <StepTitle step={1} title="Choose a CSV file" />
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) readFile(file);
                }}
                className="mt-3 flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-surface px-6 py-10 text-center transition-colors hover:border-brand-400 hover:bg-brand-50/40"
              >
                <FileUp className="size-5 text-muted-foreground" aria-hidden="true" />
                <span className="text-sm font-medium text-foreground">
                  {fileName || "Drop a CSV here, or click to browse"}
                </span>
                <span className="text-xs text-subtle-foreground">
                  Up to 2 MB · one person per row · email required
                </span>
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                aria-label="CSV file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) readFile(file);
                }}
              />
            </CardContent>
          </Card>

          {/* Step 2 — mapping */}
          {csv && (
            <Card>
              <CardContent className="pt-5">
                <StepTitle step={2} title="Map the columns" />
                <p className="mt-1 text-xs text-muted-foreground">
                  We guessed from your headers — adjust anything that looks wrong. Email is required.
                </p>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  {(
                    [
                      ["email", "Email *"],
                      ["name", "Name"],
                      ["title", "Job title"],
                      ["organization", "Organization"],
                      ["phone", "Phone"],
                      ["location", "Location"],
                    ] as const
                  ).map(([field, label]) => (
                    <div key={field}>
                      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
                      <Select
                        value={mapping[field] || "__none__"}
                        onValueChange={(v) => setMapping((m) => ({ ...m, [field]: v === "__none__" ? "" : v }))}
                      >
                        <SelectTrigger aria-label={`Column for ${label}`}>
                          {mapping[field] || "Not imported"}
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">Not imported</SelectItem>
                          {headers.map((header) => (
                            <SelectItem key={header} value={header}>
                              {header}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ))}
                </div>
                <Button className="mt-4" size="sm" onClick={() => void plan()} disabled={busy || !mapping.email}>
                  <Upload aria-hidden="true" />
                  {busy ? "Checking…" : "Validate & preview"}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Step 3 — preview & confirm */}
          {rows && summary && (
            <Card>
              <CardContent className="pt-5">
                <StepTitle step={3} title="Review and confirm" />
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <SummaryChip label={`${summary.total} rows`} />
                  <SummaryChip label={`${summary.new} new`} tone="emerald" />
                  <SummaryChip label={`${summary.updates} existing`} tone="amber" />
                  {summary.invalid > 0 ? <SummaryChip label={`${summary.invalid} invalid`} tone="danger" /> : null}
                  {summary.inFileDuplicates > 0 ? (
                    <SummaryChip label={`${summary.inFileDuplicates} in-file duplicates`} />
                  ) : null}
                </div>

                {summary.updates > 0 && (
                  <div className="mt-4 rounded-lg border bg-surface px-3.5 py-3">
                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={mode === "new-and-update"}
                        onChange={(e) => setMode(e.target.checked ? "new-and-update" : "new-only")}
                      />
                      <span>
                        <span className="font-medium text-foreground">
                          Also update {summary.updates} existing contact{summary.updates === 1 ? "" : "s"}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          Off (default): existing contacts are skipped untouched. On: mapped fields fill blanks — names and
                          details are never replaced with empty values.
                        </span>
                      </span>
                    </label>
                  </div>
                )}

                <div className="mt-4 max-h-72 overflow-y-auto rounded-lg border">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-surface-strong text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">#</th>
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Email</th>
                        <th className="px-3 py-2 font-medium">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {rows.map((row) => (
                        <tr key={row.rowNumber} className={cn(row.status === "invalid" && "opacity-60")}>
                          <td className="px-3 py-1.5 text-xs tabular-nums text-subtle-foreground">{row.rowNumber}</td>
                          <td className="max-w-40 truncate px-3 py-1.5">{row.name}</td>
                          <td className="max-w-56 truncate px-3 py-1.5 text-muted-foreground">{row.email}</td>
                          <td className="px-3 py-1.5">
                            <span className={cn("rounded-full border px-2 py-0 text-2xs font-medium", STATUS_CLASSES[row.status])}>
                              {STATUS_LABELS[row.status]}
                            </span>
                            {row.issue ? <span className="ml-2 text-xs text-subtle-foreground">{row.issue}</span> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 flex items-center gap-2">
                  <Button size="sm" onClick={() => void commit()} disabled={busy || summary.total === 0}>
                    <Check aria-hidden="true" />
                    {busy ? "Importing…" : `Import ${mode === "new-and-update" ? summary.new + summary.updates : summary.new} contacts`}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void plan()} disabled={busy}>
                    Re-check
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {!csv && (
            <EmptyState
              icon={Info}
              title="A note on privacy"
              description="Imports only add contact fields (name, email, organization, tags). Notes and message content are never part of an import or export."
            />
          )}
        </div>
      )}
    </PageContainer>
  );
}

function StepTitle({ step, title }: { step: number; title: string }) {
  return (
    <h2 className="flex items-center gap-2.5 text-sm font-semibold text-foreground">
      <span className="flex size-5 items-center justify-center rounded-full bg-brand-600 text-2xs font-semibold text-white">
        {step}
      </span>
      {title}
    </h2>
  );
}

function SummaryChip({ label, tone }: { label: string; tone?: "emerald" | "amber" | "danger" }) {
  return (
    <span
      className={cn(
        "rounded-full border px-2.5 py-1 font-medium",
        tone === "emerald"
          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
          : tone === "amber"
            ? "border-amber-200 bg-amber-50 text-amber-700"
            : tone === "danger"
              ? "border-danger-200 bg-danger-50 text-danger-700"
              : "border-border bg-surface text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}

function ResultStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-surface px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
