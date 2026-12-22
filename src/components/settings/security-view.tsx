"use client";

import { KeyRound, MonitorSmartphone, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";

export function SecurityView() {
  const { toast } = useToast();

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Password</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
                <KeyRound className="size-4.5" aria-hidden="true" />
              </span>
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                Set a strong, unique password for your account. Password changes arrive with
                the authentication backend.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                toast({
                  title: "Password changes arrive with accounts",
                  description:
                    "The full authentication backend — passwords, sessions, and 2FA — ships after this foundation phase.",
                  variant: "info",
                })
              }
            >
              Change password
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Two-factor authentication</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-foreground">
                Require a second factor at sign-in
              </p>
              <p className="mt-0.5 max-w-md text-xs leading-relaxed text-subtle-foreground">
                TOTP apps and hardware keys are on the security roadmap.
              </p>
            </div>
            <Tooltip content="Arrives with the authentication backend">
              <Switch disabled aria-label="Two-factor authentication (unavailable)" />
            </Tooltip>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Active sessions</CardTitle>
        </CardHeader>
        <CardContent>
          <EmptyState
            size="sm"
            icon={MonitorSmartphone}
            title="No sessions to show yet"
            description="Session history — devices, locations, last active — appears here once the backend ships."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sign out everywhere</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
                <ShieldCheck className="size-4.5" aria-hidden="true" />
              </span>
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                Revoke every active session at once, on all devices.
              </p>
            </div>
            <Tooltip content="Requires the authentication backend, arriving in a future phase">
              <Button variant="outline" size="sm" disabled>
                Sign out all sessions
              </Button>
            </Tooltip>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
