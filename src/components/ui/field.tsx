import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Accessible form field wrapper: label, optional description, and error
 * message wired to the control via htmlFor / aria-describedby / aria-invalid.
 * The control is cloned with these attributes, so callers only pass `id` once.
 */
export interface FieldProps {
  label: string;
  htmlFor: string;
  description?: string;
  error?: string | null;
  required?: boolean;
  optional?: boolean;
  /** Right-aligned slot next to the label, e.g. "Forgot password?". */
  labelAction?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export function Field({
  label,
  htmlFor,
  description,
  error,
  required,
  optional,
  labelAction,
  className,
  children,
}: FieldProps) {
  const describedBy = [
    description ? `${htmlFor}-description` : null,
    error ? `${htmlFor}-error` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
          {label}
          {required ? (
            <span className="ml-0.5 text-danger-600" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
        {labelAction ? (
          <div className="flex items-center">{labelAction}</div>
        ) : optional ? (
          <span className="text-xs text-subtle-foreground">Optional</span>
        ) : null}
      </div>
      {description ? (
        <p id={`${htmlFor}-description`} className="text-xs leading-relaxed text-subtle-foreground">
          {description}
        </p>
      ) : null}
      {React.isValidElement(children)
        ? React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
            id: htmlFor,
            ...(describedBy ? { "aria-describedby": describedBy } : {}),
            ...(error ? { "aria-invalid": true } : {}),
          })
        : children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs font-medium text-danger-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
