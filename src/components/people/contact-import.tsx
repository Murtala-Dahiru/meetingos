"use client";

import * as React from "react";
import Link from "next/link";
import { FileUp } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ImportField, ImportMapping, ImportMode, ImportResult, ImportSource, PlannedRow } from "@/lib/server/people/import-export";
import { cn } from "@/lib/utils";
import type { AddressBookView } from "@/lib/server/people/address-books";
import { AddressBooks } from "./address-books";
import { linkClass, send } from "./shared";

const FIELDS: [ImportField, string][] = [["email", "Email"], ["name", "Name"], ["title", "Job title"], ["organization", "Organization"], ["phone", "Phone"], ["location", "Location"], ["website", "Website"], ["tags", "Tags"]];
const FIELD_NAME = Object.fromEntries(FIELDS) as Record<ImportField, string>;
const NONE = "none";
const OUTCOME: Record<PlannedRow["outcome"], { label: string; variant: BadgeProps["variant"] }> = {
  new: { label: "New", variant: "success" },
  existing: { label: "Known", variant: "neutral" },
  repeated: { label: "Repeated", variant: "warning" },
  invalid: { label: "Skipped", variant: "danger" },
};
const MODES: { value: ImportMode; label: string; detail: string }[] = [
  { value: "fill", label: "Fill in what is missing", detail: "Empty fields and tags are added. What you already have stays." },
  { value: "new-only", label: "Leave them as they are", detail: "Only new people are added." },
  { value: "replace", label: "Use the values from the file", detail: "Values that differ are replaced by the file." },
];
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

interface File_ { name: string; csv: string; source: ImportSource; fixed: boolean; headers: string[]; sample: string[][]; total: number }

/** File, columns, check, confirm. Nothing is written before the last step. */
export function ContactImport({ books, connection }: { books: AddressBookView[]; connection: { result: string; provider: string | null } | null }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [file, setFile] = React.useState<File_ | null>(null);
  const [mapping, setMapping] = React.useState<ImportMapping>({});
  const [rows, setRows] = React.useState<PlannedRow[] | null>(null);
  const [mode, setMode] = React.useState<ImportMode>("fill");
  const [result, setResult] = React.useState<ImportResult | null>(null);
  const [filter, setFilter] = React.useState<"all" | PlannedRow["outcome"] | "conflicts">("all");
  const [busy, setBusy] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function call<T>(body: Record<string, unknown>, done: (value: T) => void) {
    setBusy(true);
    setError(null);
    const reply = await send<T & object>("/api/people/import", { body });
    setBusy(false);
    if (reply.ok) done(reply as T);
    else setError(reply.message);
  }
  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    if (chosen.size > 2_000_000) return setError("The file is larger than 2 MB.");
    const csv = await chosen.text();
    const vcard = /^\uFEFF?\s*BEGIN:VCARD/i.test(csv);
    await read(chosen.name, csv, vcard ? "vcard" : "import", vcard);
  }
  /** Fixed columns need no checking: vCards and address books say what each value is. */
  async function read(name: string, csv: string, source: ImportSource, fixed: boolean) {
    let columns: ImportMapping | null = null;
    await call<Omit<File_, "name" | "csv" | "source" | "fixed"> & { mapping: ImportMapping }>({ action: "read", csv }, (value) => {
      columns = value.mapping;
      setFile({ name, csv, source, fixed, headers: value.headers, sample: value.sample, total: value.total });
      setMapping(value.mapping);
      setRows(null);
      setResult(null);
      setFilter("all");
    });
    if (columns && fixed) await call<{ rows: PlannedRow[] }>({ action: "plan", csv, mapping: columns }, (value) => setRows(value.rows));
  }
  const reset = () => {
    setFile(null);
    setRows(null);
    setResult(null);
    setError(null);
    if (input.current) input.current.value = "";
  };
  const total = (outcome: PlannedRow["outcome"]) => rows?.filter((row) => row.outcome === outcome).length ?? 0;
  const conflicts = rows?.filter((row) => row.conflicts.length > 0).length ?? 0;
  const shown = (rows ?? []).filter((row) => filter === "all" || (filter === "conflicts" ? row.conflicts.length > 0 : row.outcome === filter));
  const step = result ? 4 : rows ? 3 : file ? 2 : 1;

  return (
    <PageContainer>
      <PageHeader title="Import people" description="From a file or an address book. You check everything before it is saved." />
      <ol aria-label="Steps" className="mt-5 flex flex-wrap gap-x-5 gap-y-1 border-b pb-3 text-[13px]">
        {["File", "Columns", "Check", "Done"].map((label, index) => <li key={label} aria-current={step === index + 1 ? "step" : undefined} className={cn("text-muted-foreground", step === index + 1 && "font-medium text-foreground")}>{index + 1}. {label}</li>)}
      </ol>
      <div className="mt-6">
        {step === 1 ? (
          <div className="max-w-2xl">
            <button
              type="button"
              disabled={busy}
              onClick={() => input.current?.click()}
              onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => { event.preventDefault(); setDragging(false); void choose(event.dataTransfer.files[0]); }}
              className={cn("flex w-full flex-col items-center gap-1.5 rounded-xl border border-dashed border-border-strong bg-surface px-6 py-12 text-center transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60", dragging && "border-brand-500 bg-brand-50")}
            >
              <FileUp className="mb-1.5 size-5 text-muted-foreground" aria-hidden="true" />
              <span className="text-body font-medium text-foreground">{busy ? "Reading the file…" : "Choose a CSV or vCard file, or drop it here"}</span>
              <span className="text-[13px] text-muted-foreground">Up to 2,000 people. Every person needs an email address.</span>
            </button>
            <input ref={input} type="file" accept=".csv,.vcf,.vcard,text/csv,text/vcard,text/x-vcard" className="sr-only" tabIndex={-1} aria-label="CSV or vCard file" onChange={(event) => void choose(event.target.files?.[0])} />
            <AddressBooks books={books} connection={connection} disabled={busy} onRead={(book, csv) => void read(book.name, csv, book.id, true)} />
          </div>
        ) : null}

        {step === 2 && file ? (
          <div className="max-w-3xl space-y-6">
            <p className="text-body text-foreground">{file.name}, {count(file.total, "person", "people")}. Check which column holds what.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {FIELDS.map(([field, label]) => {
                const column = mapping[field];
                const example = column === undefined ? null : file.sample.map((cells) => cells[column]).find(Boolean);
                return (
                  <Field key={field} label={label} htmlFor={`map-${field}`} optional={field !== "email"} description={example ? `For example: ${example.slice(0, 60)}` : undefined}>
                    <Select value={column === undefined ? NONE : String(column)} onValueChange={(value) => setMapping({ ...mapping, [field]: value === NONE ? undefined : Number(value) })}>
                      <SelectTrigger id={`map-${field}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>Not in the file</SelectItem>
                        {file.headers.map((header, index) => <SelectItem key={index} value={String(index)}>{header || `Column ${index + 1}`}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                );
              })}
            </div>
            <div className="flex gap-2">
              <Button loading={busy} disabled={mapping.email === undefined} onClick={() => void call<{ rows: PlannedRow[] }>({ action: "plan", csv: file.csv, mapping }, (value) => setRows(value.rows))}>Check the file</Button>
              <Button variant="ghost" onClick={reset}>Choose another file</Button>
            </div>
          </div>
        ) : null}

        {step === 3 && file && rows ? (
          <div className="space-y-6">
            <p className="max-w-3xl text-body text-foreground">
              {count(total("new"), "new person", "new people")}, {total("existing")} you already have{total("invalid") + total("repeated") > 0 ? `, ${total("invalid") + total("repeated")} skipped` : ""}. Nothing has been saved yet.
            </p>
            {total("existing") > 0 ? (
              <fieldset className="max-w-3xl">
                <legend className="mb-2 text-[13px] font-medium text-foreground">People you already have{conflicts > 0 ? ` (${conflicts} with different values)` : ""}</legend>
                <div className="grid gap-2 md:grid-cols-3">
                  {MODES.map((item) => (
                    <label key={item.value} className="flex cursor-pointer gap-2.5 rounded-lg border p-3 transition-colors hover:border-border-strong has-[:checked]:border-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500/60">
                      <input type="radio" name="mode" className="mt-0.5 self-start accent-foreground" checked={mode === item.value} onChange={() => setMode(item.value)} />
                      <span><span className="block text-[13px] font-medium text-foreground">{item.label}</span><span className="mt-0.5 block text-caption leading-[18px] text-muted-foreground">{item.detail}</span></span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <div>
              <div role="group" aria-label="Show" className="mb-2 flex flex-wrap gap-1.5">
                {([["all", `All ${rows.length}`], ["new", `New ${total("new")}`], ["existing", `Known ${total("existing")}`], ["conflicts", `Different ${conflicts}`], ["repeated", `Repeated ${total("repeated")}`], ["invalid", `Skipped ${total("invalid")}`]] as const).filter(([value, label]) => value === "all" || !label.endsWith(" 0")).map(([value, label]) => (
                  <Button key={value} size="xs" variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</Button>
                ))}
              </div>
              <ul className="max-h-[26rem] divide-y overflow-y-auto rounded-lg border">
                {shown.slice(0, 300).map((row) => <PlanRow key={row.line} row={row} place={row.line - (file.fixed ? 1 : 0)} mode={mode} />)}
              </ul>
              {shown.length > 300 ? <p className="mt-2 text-caption text-muted-foreground">Showing the first 300 of {shown.length}. All of them are imported.</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button loading={busy} disabled={total("new") === 0 && (mode === "new-only" || total("existing") === 0)} onClick={() => void call<{ result: ImportResult }>({ action: "commit", csv: file.csv, mapping, mode, source: file.source }, (value) => setResult(value.result))}>
                {total("new") > 0 ? `Import ${count(total("new"), "new person", "new people")}` : "Update people"}
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => (file.fixed ? reset() : setRows(null))}>{file.fixed ? "Start over" : "Back to columns"}</Button>
            </div>
          </div>
        ) : null}

        {step === 4 && result ? (
          <div className="max-w-xl">
            <h2 className="text-title-3 font-semibold text-foreground">Import finished</h2>
            <ul className="mt-3 divide-y border-y text-body text-foreground">
              {([["added", result.created], ["updated", result.updated], ["already up to date", result.unchanged], ["skipped", result.skipped]] as const).filter(([, value]) => value > 0).map(([label, value]) => <li key={label} className="flex justify-between py-2.5"><span className="first-letter:uppercase">{label}</span><span className="tabular-nums">{value.toLocaleString()}</span></li>)}
            </ul>
            <div className="mt-5 flex gap-2">
              <Link href="/people?tab=directory&sort=added" className={buttonVariants()}>See the people</Link>
              <Button variant="ghost" onClick={reset}>Import another file</Button>
            </div>
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-4 max-w-2xl text-[13px] text-danger-700">{error}</p> : null}
      </div>
    </PageContainer>
  );
}

function PlanRow({ row, place, mode }: { row: PlannedRow; place: number; mode: ImportMode }) {
  const outcome = OUTCOME[row.outcome];
  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      <span className="w-9 shrink-0 pt-0.5 text-right text-caption tabular-nums text-subtle-foreground">{place}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] text-foreground">{row.contactId ? <Link href={`/people/${row.contactId}`} target="_blank" className={linkClass}>{row.name}</Link> : row.name || "No name"} <span className="text-muted-foreground">{row.email}</span></p>
        {mode === "new-only" && row.outcome === "existing" ? null : (
          <>
            {row.fills.map((item) => <p key={item.field} className="break-words text-caption text-muted-foreground">{FIELD_NAME[item.field]}: adds “{item.value}”</p>)}
            {row.conflicts.map((item) => <p key={item.field} className="break-words text-caption text-muted-foreground">{FIELD_NAME[item.field]}: {mode === "replace" ? <>“{item.current}” becomes “{item.incoming}”</> : <>keeps “{item.current}”, the file says “{item.incoming}”</>}</p>)}
          </>
        )}
        {row.note ? <p className="text-caption text-warning-700">{row.note}</p> : null}
      </div>
      <Badge size="sm" variant={outcome.variant}>{outcome.label}</Badge>
    </li>
  );
}
