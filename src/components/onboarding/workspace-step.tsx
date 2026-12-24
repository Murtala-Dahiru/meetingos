"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { invitationToken } from "@/lib/onboarding";
import type { OnboardingData } from "@/lib/server/onboarding";
import { cn } from "@/lib/utils";
import { StepHeading } from "./step-heading";

export interface WorkspaceValues {
  choice: "keep" | "create" | "join";
  name: string;
  invitationId: string;
}

export function WorkspaceStep({ heading, organizations, invitations, email, values, onChange }: { heading: React.Ref<HTMLHeadingElement>; organizations: OnboardingData["organizations"]; invitations: OnboardingData["invitations"]; email: string; values: WorkspaceValues; onChange: React.Dispatch<React.SetStateAction<WorkspaceValues>> }) {
  const set = (patch: Partial<WorkspaceValues>) => onChange((current) => ({ ...current, ...patch }));
  const member = organizations.length > 0;
  const names = organizations.map((item) => item.name).join(", ");
  return (
    <>
      <StepHeading ref={heading} title="Where do you work?">An organization is the shared space of a team: its channels, meetings and members. Your personal workspace stays yours either way.</StepHeading>
      <fieldset className="mt-9 divide-y border-y">
        <legend className="sr-only">Workspace</legend>
        {invitations.map((invitation) => (
          <Option key={invitation.id} checked={values.choice === "join" && values.invitationId === invitation.id} onSelect={() => set({ choice: "join", invitationId: invitation.id })} title={`Join ${invitation.organizationName}`} text={`You were invited as ${invitation.role === "member" ? "a member" : `an ${invitation.role}`} at ${email}.`} />
        ))}
        <Option checked={values.choice === "keep"} onSelect={() => set({ choice: "keep" })} title={member ? `Continue with ${names}` : "Just me for now"} text={member ? "You are a member already. There is nothing to set up." : "Start in your personal workspace. You can create or join an organization any time."} />
        <Option checked={values.choice === "create"} onSelect={() => set({ choice: "create" })} title={member ? "Create another organization" : "Create an organization"} text="You will be its owner and can invite people afterwards.">
          {values.choice === "create" ? (
            <Field label="Organization name" htmlFor="setup-organization" className="mt-4" required>
              <Input autoComplete="organization" required maxLength={80} value={values.name} onChange={(event) => set({ name: event.target.value })} />
            </Field>
          ) : null}
        </Option>
      </fieldset>
      <InvitationLink />
    </>
  );
}

function Option({ checked, onSelect, title, text, children }: { checked: boolean; onSelect: () => void; title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="py-4">
      <label className="flex cursor-pointer items-start gap-3.5">
        <input type="radio" name="workspace" checked={checked} onChange={onSelect} className="mt-1 size-4 shrink-0 accent-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2" />
        <span>
          <span className={cn("block text-[16px] text-foreground", checked && "font-medium")}>{title}</span>
          <span className="mt-0.5 block text-sm leading-6 text-muted-foreground">{text}</span>
        </span>
      </label>
      {children ? <div className="pl-[30px]">{children}</div> : null}
    </div>
  );
}

/** An invitation sent to this address is listed above. A link may also have come another way. */
function InvitationLink() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [link, setLink] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  function follow() {
    const token = invitationToken(link);
    if (token) router.push(`/invite/${token}`);
    else setError("This isn't an invitation link. Copy the whole address from the message you got.");
  }
  if (!open) return <Button variant="ghost" size="sm" className="-ml-3 mt-4" onClick={() => setOpen(true)}>I have an invitation link</Button>;
  return (
    <div className="mt-6 flex items-end gap-2">
      <Field label="Invitation link" htmlFor="setup-link" error={error} className="flex-1">
        <Input autoComplete="off" spellCheck={false} value={link} onChange={(event) => setLink(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); follow(); } }} />
      </Field>
      <Button variant="outline" onClick={follow}>Open</Button>
    </div>
  );
}
