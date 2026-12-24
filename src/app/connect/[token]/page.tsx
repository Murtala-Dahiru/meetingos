import type { Metadata } from "next";
import Link from "next/link";
import AuthLayout from "@/app/(auth)/layout";
import { AuthNotice } from "@/components/auth/auth-notice";
import { AuthShell } from "@/components/auth/auth-shell";
import { AnswerInvitation } from "@/components/people/answer-invitation";
import { previewConnect } from "@/lib/server/people/invitations";
import { getSessionUser } from "@/lib/server/session";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: "Invitation to connect", robots: { index: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

const linkClass = "font-medium text-brand-700 underline underline-offset-4 transition-colors hover:text-brand-800";

/** Where an invitation link leads. Opening it changes nothing; mail scanners open links, too. */
export default async function ConnectPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [preview, user] = await Promise.all([previewConnect(token), getSessionUser().catch(() => null)]);
  if (!preview.ok) {
    return (
      <AuthLayout>
        <AuthShell title="Invitation unavailable" description="Ask the person who invited you for a new link."><AuthNotice message={preview.message} /></AuthShell>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout>
      <AuthShell title={`${preview.from} would like to connect`} description="Once you are connected, you each see what the other shares with connections. Private notes, messages and other contacts are never shared.">
        {preview.message ? <blockquote className="mb-5 whitespace-pre-line break-words border-l-2 pl-3 text-sm leading-relaxed text-foreground">{preview.message}</blockquote> : null}
        {user ? <AnswerInvitation token={token} from={preview.from} otherAddress={user.email.toLowerCase() === preview.email ? null : user.email} /> : (
          <div className="space-y-4 text-sm leading-relaxed text-muted-foreground">
            <p>This invitation was sent to <span className="break-all font-medium text-foreground">{preview.email}</span>.</p>
            <p><Link href={`${routes.signIn}?next=${encodeURIComponent(`/connect/${token}`)}`} className={linkClass}>Sign in</Link> to answer it.</p>
            <p>New to MeetingOS? <Link href={`${routes.signUp}?next=${encodeURIComponent(`/connect/${token}`)}`} className={linkClass}>Create an account</Link> with that address and you come back to this page.</p>
          </div>
        )}
      </AuthShell>
    </AuthLayout>
  );
}
