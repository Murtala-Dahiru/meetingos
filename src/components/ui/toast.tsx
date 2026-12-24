"use client";

import * as React from "react";
import * as ToastPrimitive from "@radix-ui/react-toast";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ToastVariant = "default" | "success" | "danger" | "info";

export interface ToastOptions {
  title: string;
  description?: string;
  variant?: ToastVariant;
  /** Auto-dismiss delay in ms. Default 5000. */
  duration?: number;
  /** One short follow-up, such as Undo. Always offer it elsewhere too. */
  action?: { label: string; onClick: () => void };
}

interface ToastRecord {
  id: number;
  title: string;
  description?: string;
  variant: ToastVariant;
  duration: number;
  action?: ToastOptions["action"];
}

interface ToastContextValue {
  toast: (options: ToastOptions) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function useToast() {
  const context = React.useContext(ToastContext);
  if (!context) throw new Error("useToast must be used within <ToastProvider>");
  return context;
}

let nextToastId = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastRecord[]>([]);

  const toast = React.useCallback((options: ToastOptions) => {
    const id = ++nextToastId;
    setToasts((current) => [
      ...current,
      {
        id,
        title: options.title,
        description: options.description,
        variant: options.variant ?? "default",
        duration: options.duration ?? 5000,
        action: options.action,
      },
    ]);
  }, []);

  const remove = React.useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const value = React.useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      <ToastPrimitive.Provider swipeDirection="right">
        {toasts.map((record) => (
          <ToastItem key={record.id} record={record} onOpenChange={(open) => !open && remove(record.id)} />
        ))}
        <ToastPrimitive.Viewport className="fixed inset-x-4 bottom-4 z-[100] flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:w-full sm:max-w-sm focus-visible:outline-none" />
      </ToastPrimitive.Provider>
      {children}
    </ToastContext.Provider>
  );
}

const variantIcons: Partial<Record<ToastVariant, React.ComponentType<{ className?: string }>>> = {
  success: CheckCircle2,
  danger: AlertCircle,
  info: Info,
};

const variantIconClass: Record<ToastVariant, string> = {
  default: "",
  success: "text-success-600",
  danger: "text-danger-700",
  info: "text-info-600",
};

function ToastItem({
  record,
  onOpenChange,
}: {
  record: ToastRecord;
  onOpenChange: (open: boolean) => void;
}) {
  const Icon = variantIcons[record.variant];
  return (
    <ToastPrimitive.Root
      open
      onOpenChange={onOpenChange}
      duration={record.duration}
      className={cn(
        "pointer-events-auto flex items-start gap-3 rounded-xl border bg-background p-4 shadow-lg animate-slide-up",
        "data-[state=closed]:animate-fade-out data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=end]:opacity-0",
        "transition-transform ease-emphasized",
      )}
    >
      {Icon ? <Icon className={cn("mt-0.5 size-4 shrink-0", variantIconClass[record.variant])} /> : null}
      <div className="min-w-0 flex-1">
        <ToastPrimitive.Title className="text-sm font-semibold text-foreground">
          {record.title}
        </ToastPrimitive.Title>
        {record.description ? (
          <ToastPrimitive.Description className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
            {record.description}
          </ToastPrimitive.Description>
        ) : null}
      </div>
      {record.action ? (
        <ToastPrimitive.Action
          altText={record.action.label}
          onClick={record.action.onClick}
          className="-my-1 rounded-md px-2 py-1 text-sm font-medium text-brand-700 transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          {record.action.label}
        </ToastPrimitive.Action>
      ) : null}
      <ToastPrimitive.Close
        className="rounded-md p-1 text-subtle-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        aria-label="Dismiss notification"
      >
        <X className="size-4" />
      </ToastPrimitive.Close>
    </ToastPrimitive.Root>
  );
}
