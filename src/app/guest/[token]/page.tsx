import type { Metadata } from "next";
import Link from "next/link";
import AuthLayout from "@/app/(auth)/layout";
import { AuthNotice } from "@/components/auth/auth-notice";
import { AuthShell } from "@/components/auth/auth-shell";
import { AcceptGuestButton } from "@/components/communicate/accept-guest-button";
import { routes } from "@/lib/routes";
import { previewInvite } from "@/lib/server/communicate/guests";
import { getSessionUser } from "@/lib/server/session";

// The address is a secret: it must not reach search engines or other sites.
export const metadata: Metadata = { title: "Guest invitation", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

const linkClass = "font-medium text-brand-700 underline underline-offset-4 transition-colors hover:text-brand-800";

/** Landing page for a guest link. Nothing is accepted by opening it. */
export default function GuestPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <AuthLayout>
      <Invitation params={params} />
    </AuthLayout>
  );
}

async function Invitation({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [preview, user] = await Promise.all([previewInvite(token), getSessionUser().catch(() => null)]);
  if (!preview.ok) {
    return (
      <AuthShell title="Invitation unavailable" description="Ask the person who invited you for a new link.">
        <AuthNotice message={preview.message} />
      </AuthShell>
    );
  }
  const { organizationName, email, invitedBy, where } = preview.data;
  const next = encodeURIComponent(`/guest/${token}`);
  return (
    <AuthShell title={`Join ${where} as a guest`} description={`${invitedBy} from ${organizationName} invited you. You see only this conversation space, from the moment you join.`}>
      {!user ? (
        <div className="space-y-4 text-sm leading-relaxed text-muted-foreground">
          <p>
            This invitation is for <span className="font-medium text-foreground">{email}</span>. Sign in with that address to accept it. If you are new here, create an account with it and you come back to this page.
          </p>
          <p>
            <Link href={`${routes.signIn}?next=${next}`} className={linkClass}>Sign in</Link>
            {" · "}
            <Link href={`${routes.signUp}?next=${next}`} className={linkClass}>Create an account</Link>
          </p>
        </div>
      ) : user.email.toLowerCase() !== email.toLowerCase() ? (
        <AuthNotice message={`This invitation is for ${email}, but you're signed in as ${user.email}. Sign out and sign in with the invited address to accept it.`} />
      ) : (
        <AcceptGuestButton token={token} />
      )}
    </AuthShell>
  );
}
