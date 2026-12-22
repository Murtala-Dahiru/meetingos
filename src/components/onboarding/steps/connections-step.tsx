"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { integrations } from "@/lib/config";
import type { StepProps } from "../onboarding-wizard";

export function ConnectionsStep(_: StepProps) {
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight text-foreground">
        Connect your accounts
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Optional — MeetingOS is fully native on day one. These connections simply bring your
        existing email, calendar, and chat into the Universal Inbox once they launch.
      </p>

      <ul className="mt-7 divide-y rounded-xl border">
        {integrations.map((integration) => (
          <li
            key={integration.id}
            className="flex items-center gap-3.5 px-4 py-3.5"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
              <integration.icon className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-foreground">{integration.name}</p>
                <Badge variant="warning">Planned</Badge>
              </div>
              <p className="mt-0.5 truncate text-xs text-subtle-foreground">
                {integration.category}
              </p>
            </div>
            <Tooltip content="Available when integrations launch">
              <Button variant="outline" size="sm" disabled>
                Connect
              </Button>
            </Tooltip>
          </li>
        ))}
      </ul>

      <p className="mt-6 text-xs leading-relaxed text-subtle-foreground">
        Nothing connects in this preview — and when integrations do arrive, every connection is
        opt-in and revocable from Settings → Integrations.
      </p>
    </div>
  );
}
