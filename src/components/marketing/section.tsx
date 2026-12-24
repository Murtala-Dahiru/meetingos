import { cn } from "@/lib/utils";

/** Consistent page rhythm and max width for marketing sections. */
export function SectionShell({
  id,
  tone = "default",
  className,
  children,
}: {
  id?: string;
  tone?: "default" | "muted" | "ink";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-20 py-24 sm:py-32",
        tone === "muted" && "border-y bg-surface",
        tone === "ink" && "bg-[#0c0e12] text-white",
        className,
      )}
    >
      <div className="mx-auto w-full max-w-[1200px] px-5 sm:px-6 lg:px-8">{children}</div>
    </section>
  );
}

/**
 * Section heading: a statement and one paragraph.
 */
export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "left",
  tone = "default",
  className,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  align?: "center" | "left";
  tone?: "default" | "ink";
  className?: string;
}) {
  return (
    <div className={cn("max-w-2xl", align === "center" ? "mx-auto text-center" : "text-left", className)}>
      {eyebrow ? <p className={cn("mb-4 text-[13px] font-medium", tone === "ink" ? "text-white/60" : "text-muted-foreground")}>{eyebrow}</p> : null}
      <h2
        className={cn(
          "text-balance text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] sm:text-[48px]",
          tone === "ink" ? "text-white" : "text-foreground",
        )}
      >
        {title}
      </h2>
      {description ? (
        <p
          className={cn(
            "mt-5 text-pretty text-[17px] leading-7 sm:text-[19px] sm:leading-8",
            tone === "ink" ? "text-white/65" : "text-muted-foreground",
          )}
        >
          {description}
        </p>
      ) : null}
    </div>
  );
}
