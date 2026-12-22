import Link from "next/link";
import { Check } from "lucide-react";
import { SectionHeading, SectionShell } from "@/components/marketing/section";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

const tiers = [
  {
    name: "Free",
    price: "$0",
    cadence: "forever",
    description: "For individuals getting their professional life into one place.",
    features: [
      "Personal workspace",
      "Native video meetings (preview)",
      "Calendar & scheduling basics",
      "AI notes and recaps (preview)",
    ],
    cta: "Get Started",
    highlighted: false,
  },
  {
    name: "Pro",
    price: "$12",
    cadence: "per user / month, billed annually",
    description: "For professionals whose week lives in meetings.",
    features: [
      "Everything in Free",
      "Unlimited meeting length & recordings",
      "Universal Inbox with connected accounts (when available)",
      "Long-term memory & advanced search",
      "Priority support",
    ],
    cta: "Get Started",
    highlighted: true,
  },
  {
    name: "Organization",
    price: "$24",
    cadence: "per user / month, billed annually",
    description: "For teams that meet to decide — and need to remember why.",
    features: [
      "Everything in Pro",
      "Shared team memory & people context",
      "Roles, permissions & admin controls",
      "Organization-wide settings & policies",
      "Single sign-on (when available)",
    ],
    cta: "Get Started",
    highlighted: false,
  },
];

export function PricingSection() {
  return (
    <SectionShell id="pricing" tone="muted">
      <SectionHeading
        eyebrow="Pricing"
        title="Simple plans, honestly priced"
        description="A preview of the direction. Final plans, features, and prices will be published at launch — and existing preview users will keep the best of both."
      />

      <div className="mt-6 flex justify-center">
        <Badge variant="warning" className="px-3 py-1">
          Preliminary — plans under review, nothing is charged in this preview
        </Badge>
      </div>

      <div className="mt-10 grid gap-5 lg:grid-cols-3">
        {tiers.map((tier) => (
          <div
            key={tier.name}
            className={cn(
              "relative flex flex-col rounded-2xl border bg-background p-6 shadow-xs",
              tier.highlighted && "border-brand-300 shadow-md ring-4 ring-brand-500/10",
            )}
          >
            {tier.highlighted ? (
              <span className="absolute -top-3 left-6">
                <Badge variant="brand" className="px-2.5 py-1 shadow-xs">
                  Recommended
                </Badge>
              </span>
            ) : null}
            <p className="text-sm font-semibold text-foreground">{tier.name}</p>
            <p className="mt-1 min-h-10 text-sm leading-relaxed text-muted-foreground">
              {tier.description}
            </p>
            <div className="mt-5 flex items-baseline gap-1.5">
              <span className="text-display-sm font-semibold tracking-tight text-foreground">
                {tier.price}
              </span>
              <span className="text-xs text-subtle-foreground">{tier.cadence}</span>
            </div>
            <ul className="mt-5 flex-1 space-y-2.5">
              {tier.features.map((feature) => (
                <li key={feature} className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                    <Check className="size-2.5" strokeWidth={3} aria-hidden="true" />
                  </span>
                  <span className="text-sm leading-relaxed text-foreground">{feature}</span>
                </li>
              ))}
            </ul>
            <Link
              href={routes.signUp}
              className={cn(
                "mt-6",
                buttonVariants({ variant: tier.highlighted ? "primary" : "outline" }),
                "w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              )}
            >
              {tier.cta}
            </Link>
          </div>
        ))}
      </div>

      <p className="mt-8 text-center text-sm text-subtle-foreground">
        Indicative pricing for planning purposes. Final plans may differ — and will be published
        here before anyone can be charged.
      </p>
    </SectionShell>
  );
}
