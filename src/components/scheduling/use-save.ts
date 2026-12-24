"use client";

import * as React from "react";
import { useToast } from "@/components/ui/toast";

type Result = { ok: true } | { ok: false; message: string };

/** Runs a settings action and says how it went. Its answer carries the page
 *  with the saved state, so nothing has to be loaded again. */
export function useSave() {
  const { toast } = useToast();
  const [saving, setSaving] = React.useState(false);
  const save = React.useCallback(
    async (run: () => Promise<Result>, done: string): Promise<boolean> => {
      setSaving(true);
      try {
        const result = await run();
        if (!result.ok) {
          toast({ title: "Not saved", description: result.message, variant: "danger" });
          return false;
        }
        toast({ title: done, variant: "success" });
        return true;
      } catch {
        toast({ title: "Not saved", description: "Check your connection and try again.", variant: "danger" });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [toast],
  );
  return { save, saving };
}
