"use client";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import type { StepProps } from "../onboarding-wizard";

export function OrganizationStep({ draft, errors, patch }: StepProps) {
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight text-foreground">
        Create or join an organization
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Organizations are the shared space for your team&apos;s meetings, memory, and members. You can
        also stay personal for now and switch later.
      </p>

      <div className="mt-7">
        <SegmentedControl
          aria-label="Organization mode"
          value={draft.orgMode}
          onValueChange={(orgMode) => patch({ orgMode })}
          options={[
            { value: "create", label: "Create an organization" },
            { value: "join", label: "Join with a code" },
          ]}
        />
      </div>

      <div className="mt-5">
        {draft.orgMode === "create" ? (
          <Field
            label="Organization name"
            htmlFor="onboarding-org-name"
            error={errors.orgName}
            description="Your company, team, or anything your group answers to."
          >
            <Input
              autoComplete="organization"
              placeholder="Acme, Inc."
              value={draft.orgName}
              onChange={(event) => patch({ orgName: event.target.value })}
            />
          </Field>
        ) : (
          <Field
            label="Invite code"
            htmlFor="onboarding-join-code"
            error={errors.joinCode}
            description="Ask your workspace administrator for the 6–10 character code."
          >
            <Input
              placeholder="HX4K2P"
              autoCapitalize="characters"
              spellCheck={false}
              value={draft.joinCode}
              onChange={(event) => patch({ joinCode: event.target.value.toUpperCase() })}
            />
          </Field>
        )}
      </div>

      <p className="mt-6 rounded-lg border border-dashed bg-surface/50 px-4 py-3 text-xs leading-relaxed text-subtle-foreground">
        In this preview, organization membership is stored on your device. It syncs to your
        account the moment the backend ships.
      </p>
    </div>
  );
}
