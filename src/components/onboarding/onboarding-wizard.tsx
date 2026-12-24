"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthNotice } from "@/components/auth/auth-notice";
import { send } from "@/components/people/shared";
import { Logo } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { ONBOARDING_STEPS, stepAfter, type OnboardingStep } from "@/lib/onboarding";
import { usePreferences } from "@/lib/preferences";
import { routes } from "@/lib/routes";
import type { OnboardingData } from "@/lib/server/onboarding";
import { cn } from "@/lib/utils";
import { PreferencesStep, type PreferencesValues } from "./preferences-step";
import { ProfileStep, type ProfileValues } from "./profile-step";
import { WorkspaceStep, type WorkspaceValues } from "./workspace-step";

const TITLES: Record<OnboardingStep, string> = { profile: "You", workspace: "Where you work", preferences: "Your week" };

/**
 * Three short steps. Each one is saved to the account when it is left, so a
 * reload, another device or "finish later" goes on where the person was.
 */
export function OnboardingWizard({ initialStep, data }: { initialStep: OnboardingStep; data: OnboardingData }) {
  const router = useRouter();
  const { preferences, update } = usePreferences();
  const [step, setStep] = React.useState(initialStep);
  const [busy, setBusy] = React.useState<"next" | "later" | null>(null);
  const [failure, setFailure] = React.useState<{ code?: string; message: string } | null>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const moved = React.useRef(false);

  const [profile, setProfile] = React.useState<ProfileValues>({ name: data.name, title: data.title, handle: data.handle, timeZone: data.timeZone ?? "" });
  const [workspace, setWorkspace] = React.useState<WorkspaceValues>({ choice: data.invitations[0] ? "join" : "keep", name: "", invitationId: data.invitations[0]?.id ?? "" });
  const [week, setWeek] = React.useState<PreferencesValues>({ hours: data.hours, followUpReminders: data.followUpReminders });

  // Tells screen readers and the keyboard that another step is here.
  React.useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [step]);

  function show(next: OnboardingStep) {
    moved.current = true;
    setFailure(null);
    setStep(next);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy("next");
    setFailure(null);
    const body =
      step === "profile"
        ? { step, ...profile }
        : step === "workspace"
          ? workspace.choice === "create"
            ? { step, choice: "create", name: workspace.name }
            : workspace.choice === "join"
              ? { step, choice: "join", invitationId: workspace.invitationId }
              : { step, choice: "keep" }
          : { step, ...week };
    const result = await send("/api/onboarding", { body });
    if (!result.ok) {
      setBusy(null);
      return setFailure(result);
    }
    const next = stepAfter(step);
    if (!next) return enter();
    setBusy(null);
    // What was joined or made is now among the organizations of the person.
    if (step === "workspace") router.refresh();
    show(next);
  }

  async function later() {
    setBusy("later");
    const result = await send("/api/onboarding", { body: { step: "later" } });
    if (result.ok) return enter();
    setBusy(null);
    setFailure(result);
  }

  function enter() {
    router.replace(routes.app.home);
    router.refresh();
  }

  const index = ONBOARDING_STEPS.indexOf(step);
  return (
    <div className="flex min-h-svh flex-col">
      <header className="mx-auto flex w-full max-w-xl items-center justify-between gap-4 px-6 pt-8">
        <Link href={routes.home} aria-label="MeetingOS home" className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
          <Logo />
        </Link>
        <Button variant="ghost" size="sm" loading={busy === "later"} disabled={busy !== null} onClick={() => void later()}>
          Finish later
        </Button>
      </header>
      <main className="mx-auto w-full max-w-xl flex-1 px-6 pb-16 pt-10">
        <ol className="flex gap-2" aria-label="Setup steps">
          {ONBOARDING_STEPS.map((item, position) => (
            <li key={item} className="flex-1" aria-current={item === step ? "step" : undefined}>
              <span aria-hidden="true" className={cn("block h-1 rounded-full", position <= index ? "bg-brand-600" : "bg-border")} />
              <span className={cn("mt-2 block text-[13px]", item === step ? "font-medium text-foreground" : "text-muted-foreground")}>{TITLES[item]}</span>
            </li>
          ))}
        </ol>
        <form noValidate onSubmit={(event) => void save(event)} className="mt-10">
          {step === "profile" ? <ProfileStep heading={heading} photo={data.photo} values={profile} onChange={setProfile} conflict={failure?.code === "conflict" ? failure.message : null} /> : null}
          {step === "workspace" ? <WorkspaceStep heading={heading} organizations={data.organizations} invitations={data.invitations} email={data.email} values={workspace} onChange={setWorkspace} /> : null}
          {step === "preferences" ? <PreferencesStep heading={heading} timeFormat={preferences.timeFormat} weekStart={preferences.weekStart} onDisplay={update} detailedHours={data.hours === null} values={week} onChange={setWeek} /> : null}
          {failure && !(step === "profile" && failure.code === "conflict") ? <AuthNotice tone="danger" className="mt-6" message={failure.message} /> : null}
          <div className="mt-10 flex items-center justify-between gap-3">
            {index > 0 ? (
              <Button variant="ghost" disabled={busy !== null} onClick={() => show(ONBOARDING_STEPS[index - 1]!)}>Back</Button>
            ) : (
              <span />
            )}
            <Button type="submit" size="lg" loading={busy === "next"} disabled={busy !== null}>
              {stepAfter(step) ? "Continue" : "Open MeetingOS"}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
