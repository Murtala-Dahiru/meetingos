import type * as React from "react";

/** Text pages of the public site. Drafts say so before anything else. */
export function LegalPage({ title, intro, draft, updated, children }: { title: string; intro: string; draft?: boolean; updated?: string; children: React.ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-[760px] px-5 pb-24 pt-14 sm:px-6 sm:pt-20">
      <h1 className="text-balance text-[38px] font-semibold leading-[1.05] tracking-[-0.04em] text-foreground sm:text-[56px]">{title}</h1>
      <p className="mt-5 text-pretty text-[18px] leading-8 text-muted-foreground">{intro}</p>
      {draft ? (
        <div role="note" className="mt-8 rounded-xl border border-warning-200 bg-warning-50 p-4 text-[15px] leading-6 text-warning-700">
          <strong className="font-semibold">Draft for legal review.</strong> This page describes how the software works. It hasn&apos;t been checked by a lawyer, is not a final agreement and makes no claim to meet any particular law.
        </div>
      ) : null}
      <div className="mt-12 space-y-10">{children}</div>
      {updated ? <p className="mt-14 border-t pt-5 text-[13px] text-subtle-foreground">Last changed {updated}</p> : null}
    </article>
  );
}

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-foreground">{title}</h2>
      <div className="mt-3 space-y-3 text-[16px] leading-7 text-muted-foreground [&_a]:font-medium [&_a]:text-brand-700 [&_a]:underline [&_a]:underline-offset-4 [&_li]:pl-1 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">{children}</div>
    </section>
  );
}

/** A decision only the operator of MeetingOS can make. */
export function ToDecide({ children }: { children: React.ReactNode }) {
  return <span className="rounded bg-warning-50 px-1.5 py-0.5 text-[15px] text-warning-700">[To be completed: {children}]</span>;
}
