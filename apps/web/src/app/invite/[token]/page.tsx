import Link from 'next/link';
import { continueInvite, peekInvite } from '@/app/actions/invite-accept';
import { LegalLink } from '@/components/layout/legal-links';
import { RESELLER_MAY, RESELLER_NEVER } from '@/lib/reseller-words';
import { BrandLockup, Button } from '@/components/ui/bookone-ui';

export default async function InviteTokenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const peek = await peekInvite(token);

  return (
    <main className="auth-page">
      <div className="auth-panel auth-card">
        <BrandLockup />
        <h1>Join a BookOne workspace</h1>
        {peek.ok ? (
          <>
            <p>
              You were invited to <strong>{peek.company}</strong> as {peek.email}.
            </p>
            {peek.reseller ? (
              <p>
                <strong>{peek.reseller}</strong> set this company up for you. You become its owner, and {peek.reseller} bills you for BookOne at the price you agree with it. It may {RESELLER_MAY}. {RESELLER_NEVER} Your free trial starts when you join.
              </p>
            ) : null}
            <p>Sign in or create an account with that email to join. You will not get a separate company.</p>
            <form action={continueInvite}>
              <input type="hidden" name="token" value={token} />
              <Button variant="primary" type="submit">
                Continue
              </Button>
            </form>
            <p className="auth-terms">
              By joining, you agree to the <LegalLink page="terms" /> and <LegalLink page="privacy" />.
            </p>
          </>
        ) : (
          <>
            <p>This invite is not valid.</p>
            <Link href="/login">
              <Button variant="secondary" type="button">
                Go to sign in
              </Button>
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
