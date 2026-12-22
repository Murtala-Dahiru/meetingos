import { PreferencesProvider } from "@/lib/preferences";

export default function OnboardingLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <PreferencesProvider>
      <div className="min-h-svh bg-surface">{children}</div>
    </PreferencesProvider>
  );
}
