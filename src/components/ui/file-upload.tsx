"use client";

import * as React from "react";
import { FileText, UploadCloud, X } from "lucide-react";
import { cn } from "@/lib/utils";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * File upload surface: click-to-browse or drag-and-drop, with real local file
 * tracking (name, size, remove). No upload happens — wire `onFilesSelected`
 * to a real endpoint when the module ships.
 */
export function FileUpload({
  accept,
  multiple = false,
  label = "Click or drag files here",
  hint,
  onFilesSelected,
  className,
}: {
  accept?: string;
  multiple?: boolean;
  label?: string;
  hint?: string;
  onFilesSelected?: (files: File[]) => void;
  className?: string;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = React.useState(false);
  const [files, setFiles] = React.useState<File[]>([]);

  const commit = (next: File[]) => {
    setFiles(next);
    onFilesSelected?.(next);
  };

  const addFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    commit(multiple ? [...files, ...Array.from(list)] : [list[0]!]);
  };

  const removeFile = (index: number) => {
    commit(files.filter((_, i) => i !== index));
  };

  const handleClick = () => inputRef.current?.click();

  return (
    <div className={className}>
      <div
        role="button"
        tabIndex={0}
        aria-label={`${label}${hint ? `. ${hint}` : ""}`}
        onClick={handleClick}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            handleClick();
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
        className={cn(
          "cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          dragging
            ? "border-brand-500 bg-brand-50/50"
            : "border-border-strong bg-surface/50 hover:border-brand-400 hover:bg-brand-50/30",
        )}
      >
        <UploadCloud className="mx-auto size-5 text-subtle-foreground" aria-hidden="true" />
        <p className="mt-2.5 text-sm font-medium text-foreground">{label}</p>
        {hint ? <p className="mt-0.5 text-xs text-subtle-foreground">{hint}</p> : null}
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          className="sr-only"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = "";
          }}
          tabIndex={-1}
        />
      </div>
      {files.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="flex items-center gap-2.5 rounded-lg border bg-background px-3 py-2 shadow-xs"
            >
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{file.name}</span>
              <span className="shrink-0 text-xs text-subtle-foreground">
                {formatBytes(file.size)}
              </span>
              <button
                type="button"
                onClick={() => removeFile(index)}
                className="rounded-md p-1 text-subtle-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                aria-label={`Remove ${file.name}`}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
