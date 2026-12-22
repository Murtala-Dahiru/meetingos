"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { usePreferences } from "@/lib/preferences";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import {
  validateEmail,
  validateJoinCode,
  validateName,
  validateOrganizationName,
} from "@/lib/validation";
import { WelcomeStep } from "./steps/welcome-step";
import { ProfileStep } from "./steps/profile-step";
import { OrganizationStep } from "./steps/organization-step";
import { PreferencesStep } from "./steps/preferences-step";
import { ConnectionsStep } from "./steps/connections-step";
import { FinishStep } from "./steps/finish-step";

/* ─── Draft state ─────────────────────────────────────────────────────────── */

export interface OnboardingDraft {
  step: number;
  name: string;
  email: string;
  role: string;
  timezone: string;
  orgMode: "create" | "join";
  orgName: string;
  joinCode: string;
  timeFormat: "12h" | "24h";
  weekStart: "sunday" | "monday";
}

export const initialDraft: OnboardingDraft = {
  step: 0,
  name: "",
  email: "",
  role: "",
  timezone: "",
  orgMode: "create",
  orgName: "",
  joinCode: "",
  timeFormat: "12h",
  weekStart: "monday",
};

export type StepErrors = Partial<
  Record<"name" | "email" | "orgName" | "joinCode", string>
>;

export interface StepProps {
  draft: OnboardingDraft;
  errors: StepErrors;
  patch: (partial: Partial<OnboardingDraft>) => void;
  goTo: (step: number) => void;
}

const STORAGE_KEY = "meetingos:onboarding-draft:v1";

/* ─── Steps ───────────────────────────────────────────────────────────────── */

const stepMeta = [
  { id: "welcome", title: "Welcome", nextLabel: "Let's get started" },
  { id: "profile", title: "Personal profile", nextLabel: "Continue" },
  { id: "organization", title: "Your organization", nextLabel: "Continue" },
  { id: "preferences", title: "Preferences", nextLabel: "Continue" },
  { id: "connections", title: "Connections", nextLabel: "Continue without connecting" },
  { id: "finish", title: "Ready", nextLabel: "Enter the workspace" },
] as const;

function validateStep(step: number, draft: OnboardingDraft): StepErrors {
  const errors: StepErrors = {};
  if (step === 1) {
    const name = validateName(draft.name);
    if (name) errors.name = name;
    if (draft.email.trim()) {
      const email = validateEmail(draft.email);
      if (email) errors.email = email;
    }
  }
  if (step === 2) {
    if (draft.orgMode === "create") {
      const orgName = validateOrganizationName(draft.orgName);
      if (orgName) errors.orgName = orgName;
    } else {
      const joinCode = validateJoinCode(draft.joinCode);
      if (joinCode) errors.joinCode = joinCode;
    }
  }
  return errors;
}

/* ─── Wizard ──────────────────────────────────────────────────────────────── */

export function OnboardingWizard() {
  const router = useRouter();
  const { toast } = useToast();
  const { update } = usePreferences();

  const [draft, setDraft] = React.useState<OnboardingDraft>(initialDraft);
  const [hydrated, setHydrated] = React.useState(false);
  const [resumed, setResumed] = React.useState(false);
  const [errors, setErrors] = React.useState<StepErrors>({});
  const [finishing, setFinishing] = React.useState(false);

  // Restore a saved draft (progress persists on this device until the backend ships).
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<OnboardingDraft>;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the saved draft after mount (SSR-safe)
        setDraft({
          ...initialDraft,
          ...parsed,
          step: Math.min(Math.max(parsed.step ?? 0, 0), stepMeta.length - 1),
        });
        setResumed(true);
      }
    } catch {
      // Corrupted draft — start fresh.
    }
    setHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Storage unavailable — progress persists in memory only.
    }
  }, [draft, hydrated]);

  const step = draft.step;
  const meta = stepMeta[step]!;

  const patch = React.useCallback((partial: Partial<OnboardingDraft>) => {
    setDraft((current) => ({ ...current, ...partial }));
  }, []);

  const goTo = React.useCallback((next: number) => {
    setErrors({});
    setDraft((current) => ({ ...current, step: next }));
  }, []);

  function handleContinue() {
    const stepErrors = validateStep(step, draft);
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      return;
    }
    if (step < stepMeta.length - 1) {
      goTo(step + 1);
    } else {
      void handleFinish();
    }
  }

  async function handleFinish() {
    setFinishing(true);
    update({
      profile: {
        name: draft.name.trim(),
        email: draft.email.trim(),
        role: draft.role,
        timezone: draft.timezone,
      },
      workspace:
        draft.orgMode === "create"
          ? { name: draft.orgName.trim(), kind: "organization", type: "" }
          : { name: "Team workspace", kind: "organization", type: "" },
      timeFormat: draft.timeFormat,
      weekStart: draft.weekStart,
    });
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to clean up.
    }
    toast({
      title: "Welcome to MeetingOS",
      description: "Your setup is saved on this device and applied to the workspace.",
      variant: "success",
    });
    router.push(routes.app.home);
  }

  return (
    <div className="flex min-h-svh flex-col">
      {/* Header + progress */}
      <div className="mx-auto w-full max-w-xl px-6 pt-8">
        <div className="flex items-center justify-between">
          <Link
            href={routes.home}
            aria-label="MeetingOS home"
            className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
          >
            <Logo />
          </Link>
          <Link
            href={routes.app.home}
            className="rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
          >
            Save & exit
          </Link>
        </div>

        <div className="mt-10 flex items-baseline justify-between gap-4">
          <p className="text-xs font-medium text-subtle-foreground">
            Step {step + 1} of {stepMeta.length} · {meta.title}
          </p>
          {resumed ? (
            <p className="text-xs text-subtle-foreground">Resumed from your last visit</p>
          ) : null}
        </div>
        <div className="mt-2 flex gap-1.5">
          {stepMeta.map((item, index) => {
            const state =
              index < step ? "completed" : index === step ? "current" : "upcoming";
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => index < step && goTo(index)}
                disabled={index >= step}
                aria-label={`Step ${index + 1} of ${stepMeta.length}: ${item.title}${
                  state === "completed" ? " (completed — click to go back)" : state === "current" ? " (current step)" : ""
                }`}
                aria-current={state === "current" ? "step" : undefined}
                className={cn(
                  "h-1.5 flex-1 rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
                  state === "completed" && "bg-brand-600 hover:bg-brand-700 cursor-pointer",
                  state === "current" && "bg-brand-400",
                  state === "upcoming" && "bg-border",
                )}
              />
            );
          })}
        </div>
      </div>

      {/* Step card */}
      <main className="mx-auto w-full max-w-xl flex-1 px-6 py-8">
        <div
          key={meta.id}
          className="animate-fade-in rounded-2xl border bg-background p-6 shadow-xs sm:p-8"
        >
          {step === 0 ? <WelcomeStep draft={draft} errors={errors} patch={patch} goTo={goTo} /> : null}
          {step === 1 ? <ProfileStep draft={draft} errors={errors} patch={patch} goTo={goTo} /> : null}
          {step === 2 ? <OrganizationStep draft={draft} errors={errors} patch={patch} goTo={goTo} /> : null}
          {step === 3 ? <PreferencesStep draft={draft} errors={errors} patch={patch} goTo={goTo} /> : null}
          {step === 4 ? <ConnectionsStep draft={draft} errors={errors} patch={patch} goTo={goTo} /> : null}
          {step === 5 ? <FinishStep draft={draft} errors={errors} patch={patch} goTo={goTo} /> : null}
        </div>

        <div className="mt-5 flex items-center justify-between gap-3">
          {step === 0 ? (
            <Link
              href={routes.app.home}
              className="rounded-lg text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
            >
              Skip — explore first
            </Link>
          ) : (
            <Button variant="ghost" onClick={() => goTo(step - 1)}>
              Back
            </Button>
          )}
          <Button
            onClick={handleContinue}
            loading={finishing && step === stepMeta.length - 1}
          >
            {meta.nextLabel}
          </Button>
        </div>
      </main>
    </div>
  );
}
