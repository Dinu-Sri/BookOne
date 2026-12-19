'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { replaceRecoveryCodesAction, turnOffTwoFactorAction } from '@/app/actions/two-factor';
import { RecoveryCodes, TwoFactorSetup } from '@/components/auth/two-factor';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askText } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';

function day(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' });
}

/** Account → Security: turn two-factor sign-in on or off, and make new recovery codes. */
export function AccountSecurity(props: { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number; required: boolean; recovered: boolean }) {
  const router = useRouter();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [setup, setSetup] = useState(false);

  async function askCode(title: string, message: string, confirmLabel: string, tone: 'primary' | 'danger' = 'primary') {
    return askText({ title, message, label: 'Code from your authenticator app, or a recovery code', confirmLabel, tone, placeholder: '123456' });
  }

  async function newCodes() {
    const code = await askCode('New recovery codes', 'Your unused recovery codes stop working and ten new ones are shown once.', 'Make new codes');
    if (!code) return;
    await withFormPending(async () => {
      const r = await replaceRecoveryCodesAction(code);
      if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
      setCodes(r.recoveryCodes);
    });
  }

  async function turnOff() {
    const code = await askCode(
      'Turn off two-factor sign-in',
      'Signing in will need only your password (or Google). Your recovery codes stop working.',
      'Turn off',
      'danger',
    );
    if (!code) return;
    await withFormPending(async () => {
      const r = await turnOffTwoFactorAction(code);
      if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
      pushStatusToast({ kind: 'success', message: 'Two-factor sign-in is off.' });
      router.refresh();
    });
  }

  return (
    <div className="workspace ux-page">
      <header className="ux-head">
        <div className="ux-head-text">
          <h1 className="page-title">Security</h1>
          <p>How you sign in to BookOne. This is your own sign-in, the same in every company you belong to.</p>
        </div>
      </header>

      {props.recovered ? (
        <div className="two-factor-warning" role="status">
          You signed in with a recovery code. {props.recoveryCodesLeft} left. If you lost your phone, turn two-factor sign-in off and on again with
          your new phone, or make new recovery codes.
        </div>
      ) : null}

      <section className="ux-card two-factor-panel">
        <div className="ux-card-head">
          <h2>Two-factor sign-in</h2>
          <Badge tone={props.enabled ? 'success' : 'neutral'}>{props.enabled ? 'On' : 'Off'}</Badge>
        </div>
        <div className="ux-card-body">
        {codes ? (
          <RecoveryCodes
            codes={codes}
            onDone={() => {
              setCodes(null);
              router.refresh();
            }}
          />
        ) : props.enabled ? (
          <>
            <p>
              On since {day(props.enabledAt)}. Each new sign-in asks for a code from your authenticator app as well as your password or Google.
              {props.required ? ' BookOne operators keep it on.' : ''}
            </p>
            <p>
              <strong>{props.recoveryCodesLeft}</strong> of 10 recovery codes left.
            </p>
            <div className="two-factor-actions">
              <Button variant="secondary" type="button" onClick={newCodes}>
                New recovery codes
              </Button>
              {props.required ? null : (
                <Button variant="ghost" type="button" onClick={turnOff}>
                  Turn off
                </Button>
              )}
            </div>
          </>
        ) : setup ? (
          <TwoFactorSetup
            onDone={() => {
              setSetup(false);
              pushStatusToast({ kind: 'success', message: 'Two-factor sign-in is on.' });
              router.refresh();
            }}
          />
        ) : (
          <>
            <p>Protect your account with a code from an authenticator app on your phone, asked once each time you sign in.</p>
            <Button variant="primary" type="button" onClick={() => setSetup(true)}>
              Turn on two-factor sign-in
            </Button>
          </>
        )}
        </div>
      </section>
    </div>
  );
}
