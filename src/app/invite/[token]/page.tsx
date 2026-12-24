import type { Metadata } from "next";
import Link from "next/link";
import AuthLayout from "@/app/(auth)/layout";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthNotice } from "@/components/auth/auth-notice";
import { AcceptInvitationButton } from "@/components/auth/accept-invitation-button";
import { previewInvitation } from "@/lib/server/orgs/service";
import { getSessionUser } from "@/lib/server/session";
import { routes } from "@/lib/routes";

// The address is a secret: it must not reach search engines or other sites.
export const metadata: Metadata = { title: "Join organization", robots: { index: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

const linkClass =
  "font-medium text-brand-700 underline underline-offset-4 transition-colors hover:text-brand-800";

/** Landing page for an organization invitation link. Acceptance happens server-side. */
export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  // A first visit: same frame as sign-in.
  return (
    <AuthLayout>
      <Invitation params={params} />
    </AuthLayout>
  );
}

async function Invitation({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [preview, user] = await Promise.all([previewInvitation(token), getSessionUser().catch(() => null)]);

  if (!preview.ok) {
    return (
      <AuthShell title="Invitation unavailable" description="Ask the person who invited you for a new link.">
        <AuthNotice message={preview.message} />
      </AuthShell>
    );
  }

  const { organizationName, email, role } = preview.data;
  const next = encodeURIComponent(`/invite/${token}`);

  return (
    <AuthShell
      title={`Join ${organizationName}`}
      description={`You've been invited as ${role === "member" ? "a member" : `an ${role}`}.`}
    >
      {!user ? (
        <div className="space-y-4 text-sm leading-relaxed text-muted-foreground">
          <p>
            This invitation is for <span className="font-medium text-foreground">{email}</span>. Sign
            in with that address to accept it. If you are new here, create an account with it and you
            come back to this page.
          </p>
          <p>
            <Link href={`${routes.signIn}?next=${next}`} className={linkClass}>Sign in</Link>
            {" · "}
            <Link href={`${routes.signUp}?next=${next}`} className={linkClass}>Create an account</Link>
          </p>
        </div>
      ) : user.email !== email ? (
        <AuthNotice
          message={`This invitation is for ${email}, but you're signed in as ${user.email}. Sign out and sign in with the invited address to accept it.`}
        />
      ) : (
        <AcceptInvitationButton token={token} organizationName={organizationName} />
      )}
    </AuthShell>
  );
}
