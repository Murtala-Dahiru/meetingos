"use client";

/**
 * Demo Mode entry — clearly labeled, one click into the workspace. The
 * server provisions a dedicated demo identity with isolated sample data
 * (labeled sample conversations and events); it never touches real user
 * accounts. Disabled entirely unless DEMO_MODE_ENABLED=true.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authGateway } from "@/lib/auth";
import { routes } from "@/lib/routes";

export function DemoSignInButton() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleDemoSignIn() {
    setLoading(true);
    setError(null);
    const result = await authGateway.demoSignIn();
    if (result.ok) {
      router.push(routes.app.home);
      return;
    }
    setLoading(false);
    setError(result.message);
  }

  return (
    <div className="mt-5">
      <div className="relative" aria-hidden="true">
        <div className="absolute inset-0 flex items-center"><span className="w-full border-t" /></div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-background px-2 text-subtle-foreground">or</span>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        className="mt-5 w-full"
        onClick={() => void handleDemoSignIn()}
        disabled={loading}
        aria-describedby={error ? "demo-sign-in-error" : undefined}
      >
        {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FlaskConical aria-hidden="true" />}
        {loading ? "Starting Demo Mode…" : "Continue with Demo Mode"}
      </Button>
      <p className="mt-2 text-center text-xs leading-relaxed text-subtle-foreground">
        Demo Mode — explore MeetingOS with labeled sample data. No account needed; the demo
        workspace is isolated from real user data.
      </p>
      {error ? (
        <p id="demo-sign-in-error" role="alert" className="mt-2 text-center text-xs font-medium text-danger-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
