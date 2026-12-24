"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useOptions } from "./tags";

const ALL = "all";

/** Chooses who goes into the file, and says what is in it. */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { options } = useOptions();
  const [tag, setTag] = React.useState(ALL);
  const [organization, setOrganization] = React.useState(ALL);
  const [archived, setArchived] = React.useState(false);
  const [format, setFormat] = React.useState("csv");
  const query = new URLSearchParams({ ...(tag === ALL ? {} : { tag }), ...(organization === ALL ? {} : { org: organization }), ...(archived ? { archived: "1" } : {}), ...(format === "vcard" ? { format } : {}) });

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Export people</DialogTitle>
          <DialogDescription>A file with names, addresses, phone numbers, roles and tags. Notes, messages and meetings are not included.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="File type" htmlFor="export-format">
            <Select value={format} onValueChange={setFormat}>
              <SelectTrigger id="export-format"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="csv">CSV, for spreadsheets</SelectItem>
                <SelectItem value="vcard">vCard, for phones and address books</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Organization" htmlFor="export-org">
            <Select value={organization} onValueChange={setOrganization}>
              <SelectTrigger id="export-org"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Everyone</SelectItem>
                {options?.organizations.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Tag" htmlFor="export-tag">
            <Select value={tag} onValueChange={setTag}>
              <SelectTrigger id="export-tag"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Any tag</SelectItem>
                {options?.tags.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <CheckboxLabel id="export-archived" label="Include archived people" checked={archived} onCheckedChange={(value) => setArchived(value === true)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <a href={`/api/people/export?${query}`} download className={cn(buttonVariants())} onClick={() => window.setTimeout(onClose, 300)}>
            <Download aria-hidden="true" /> Download
          </a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
