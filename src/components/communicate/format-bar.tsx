"use client";

import { Bold, Code, Italic, List, ListOrdered, SquareCode, Strikethrough, TextQuote, type LucideIcon } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";

export type Format = "bold" | "italic" | "strike" | "code" | "quote" | "bullets" | "numbers" | "block";

const FORMATS: ({ id: Format; label: string; keys?: string; icon: LucideIcon } | null)[] = [
  { id: "bold", label: "Bold", keys: "Ctrl B", icon: Bold },
  { id: "italic", label: "Italic", keys: "Ctrl I", icon: Italic },
  { id: "strike", label: "Strikethrough", keys: "Ctrl Shift X", icon: Strikethrough },
  null,
  { id: "bullets", label: "List", keys: "Ctrl Shift 8", icon: List },
  { id: "numbers", label: "Numbered list", keys: "Ctrl Shift 7", icon: ListOrdered },
  { id: "quote", label: "Quote", keys: "Ctrl Shift 9", icon: TextQuote },
  null,
  { id: "code", label: "Code", keys: "Ctrl E", icon: Code },
  { id: "block", label: "Code block", icon: SquareCode },
];

export function FormatBar({ onFormat }: { onFormat: (format: Format) => void }) {
  return (
    <div role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5 overflow-x-auto border-b px-1.5 py-1 [scrollbar-width:none]">
      {FORMATS.map((format, index) =>
        format ? (
          <Tooltip key={format.id} content={format.keys ? `${format.label} (${format.keys})` : format.label}>
            {/* Keeps the selection in the text field. */}
            <button type="button" aria-label={format.label} onPointerDown={(event) => event.preventDefault()} onClick={() => onFormat(format.id)} className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 md:size-7 [&_svg]:size-4"><format.icon aria-hidden="true" /></button>
          </Tooltip>
        ) : <span key={index} aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />,
      )}
    </div>
  );
}
