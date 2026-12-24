"use client";

import * as React from "react";
import Link from "next/link";
import { SectionTitle } from "@/components/app/page-header";
import { usePart, useHome } from "@/components/home/use-home";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { HomeData, PartName } from "@/lib/home/model";
import { cn } from "@/lib/utils";

/** What every section of Home does the same way: wait, fail alone, try again. */

export function HomePart<K extends PartName>({
  name,
  title,
  className,
  fallback,
  quiet = false,
  children,
}: {
  name: K;
  /** What didn't load, for the message: "Your messages". */
  title: string;
  /** The place in the grid; also for the waiting and the failed state. */
  className?: string;
  fallback: React.ReactNode;
  /** Say nothing when it fails: another section already does. */
  quiet?: boolean;
  children: (data: HomeData[K]) => React.ReactNode;
}) {
  const { fresh } = useHome();
  const failed = quiet ? null : <PartFailed name={name} title={title} className={className} />;
  return (
    <Boundary fallback={failed} data={fresh[name]}>
      <React.Suspense fallback={fallback}>
        <Loaded name={name} failed={failed}>
          {children}
        </Loaded>
      </React.Suspense>
    </Boundary>
  );
}

function Loaded<K extends PartName>({ name, failed, children }: { name: K; failed: React.ReactNode; children: (data: HomeData[K]) => React.ReactNode }) {
  const part = usePart(name);
  return part.ok ? children(part.data) : failed;
}

function PartFailed({ name, title, className }: { name: PartName; title: string; className?: string }) {
  const { refresh } = useHome();
  const [busy, setBusy] = React.useState(false);
  return (
    <section className={className}>
      <SectionTitle title={title} />
      <div role="alert" className="flex items-center justify-between gap-3 py-3">
        <p className="text-body text-muted-foreground">This didn’t load.</p>
        <Button
          variant="outline"
          size="sm"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await refresh([name]);
            setBusy(false);
          }}
        >
          Try again
        </Button>
      </div>
    </section>
  );
}

/** A section that breaks while drawing takes only itself down, until it gets new data. */
class Boundary extends React.Component<{ fallback: React.ReactNode; data: unknown; children: React.ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidUpdate(before: { data: unknown }) {
    if (this.state.broken && before.data !== this.props.data) this.setState({ broken: false });
  }
  componentDidCatch(error: unknown) {
    console.error("[home] a section could not be drawn", error);
  }
  render() {
    return this.state.broken ? this.props.fallback : this.props.children;
  }
}

export function RowsSkeleton({ title, rows = 3, mark = "size-8", className }: { title: string; rows?: number; mark?: string; className?: string }) {
  return (
    <section className={className} aria-busy="true">
      <SectionTitle title={title} />
      <ul className="pt-2" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="flex items-center gap-3 py-2.5">
            <Skeleton className={cn("shrink-0 rounded-full", mark)} />
            <span className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5" style={{ width: `${68 - index * 11}%` }} />
              <Skeleton className="h-3" style={{ width: `${44 - index * 7}%` }} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Rows breathe or sit close, as the person chose. */
export const rowSpace = "py-2.5 group-data-[density=compact]/home:py-1.5";
export const rowHover = "relative rounded-lg px-3 transition-colors hover:bg-surface focus-within:bg-surface";
export const textLink = "font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none";

/** Makes the whole row open something, while buttons on it stay buttons. */
export function CoverLink({ href, className, children, ...props }: React.ComponentPropsWithoutRef<typeof Link>) {
  return (
    <Link href={href} className={cn("outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-brand-500/60", className)} {...props}>
      {children}
    </Link>
  );
}

export const plural = (value: number, one: string, many = `${one}s`) => `${value} ${value === 1 ? one : many}`;
