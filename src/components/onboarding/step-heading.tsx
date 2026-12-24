import type * as React from "react";

export function StepHeading({ ref, title, children }: { ref: React.Ref<HTMLHeadingElement>; title: string; children: React.ReactNode }) {
  return (
    <>
      <h1 ref={ref} tabIndex={-1} className="text-balance text-[28px] font-semibold leading-[1.12] tracking-[-0.03em] text-foreground outline-none sm:text-[36px]">{title}</h1>
      <p className="mt-3 max-w-[52ch] text-[16px] leading-7 text-muted-foreground">{children}</p>
    </>
  );
}
