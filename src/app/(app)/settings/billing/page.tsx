import type { Metadata } from "next";
import { SettingsPage, SettingsSection } from "@/components/settings/ui";

export const metadata: Metadata = { title: "Billing" };

export default function BillingSettingsPage() {
  return (
    <SettingsPage title="Billing" description="Plans and payment.">
      <SettingsSection id="plan" title="Plan">
        <div className="max-w-xl space-y-2 py-4 text-body leading-6">
          <p className="font-medium text-foreground">There is nothing to pay or to choose.</p>
          <p className="text-muted-foreground">MeetingOS has no paid plans yet and doesn&apos;t take payments, so there are no invoices, cards or limits by plan. If that changes, this page will show it, and nothing will be charged without your agreement.</p>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
