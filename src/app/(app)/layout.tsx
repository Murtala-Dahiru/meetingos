import { AppShell } from "@/components/app/app-shell";
import { PreferencesProvider } from "@/lib/preferences";

export default function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <PreferencesProvider>
      <AppShell>{children}</AppShell>
    </PreferencesProvider>
  );
}
