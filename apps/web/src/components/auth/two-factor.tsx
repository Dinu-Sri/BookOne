'use client';

import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  confirmSignInCodeAction,
  confirmTwoFactorSetupAction,
  startTwoFactorSetupAction,
} from '@/app/actions/two-factor';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { TextField } from '@/components/ui/text-field';

/**
 * Two-factor sign-in screens (docs/PARTNER_PROGRAMME_DESIGN.md 19.1): adding an authenticator app (QR code, the key as
 * text, a code to confirm, then ten recovery codes shown once) and the sign-in code step. Used on the login page and in
 * Account → Security.
 */

function groupKey(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

export function RecoveryCodes({ codes, onDone, doneLabel = 'I have saved them' }: { codes: string[]; onDone: () => void; doneLabel?: string }) {
  const [copied, setCopied] = useState(false);
  const text = `BookOne recovery codes\nEach code works once, if you cannot use your authenticator app.\n\n${codes.join('\n')}\n`;
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bookone-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="two-factor-codes">
      <p>
        <strong>Save these recovery codes now.</strong> Each one signs you in once if you lose your phone. They are not shown again.
      </p>
      <ol className="two-factor-code-list" aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <div className="two-factor-actions">
        <Button
          variant="secondary"
          type="button"
          onClick={async () => {
            await navigator.clipboard?.writeText(text).catch(() => undefined);
            setCopied(true);
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button variant="secondary" type="button" onClick={download}>
          Download
        </Button>
        <Button variant="primary" type="button" onClick={onDone}>
          {doneLabel}
        </Button>
      </div>
    </div>
  );
}

/** Add an authenticator: start, scan, confirm with a code, save the recovery codes. */
export function TwoFactorSetup({ onDone, intro }: { onDone: () => void; intro?: string }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setError('');
    setBusy(true);
    try {
      await withFormPending(async () => {
        const r = await startTwoFactorSetupAction();
        if (!r.ok) return setError(r.error);
        setSecret(r.secret);
        setQr(r.qr);
        setCode('');
      });
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await withFormPending(async () => {
        const r = await confirmTwoFactorSetupAction(code);
        if (!r.ok) return setError(r.error);
        setCodes(r.recoveryCodes);
      });
    } finally {
      setBusy(false);
    }
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} doneLabel="I have saved them, continue" />;

  if (!secret) {
    return (
      <div className="two-factor-start">
        <p>{intro ?? 'Use an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.'}</p>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <Button variant="primary" type="button" onClick={start} disabled={busy}>
          <ShieldCheck size={16} aria-hidden /> Set up the authenticator
        </Button>
      </div>
    );
  }

  return (
    <form className="two-factor-setup" onSubmit={confirm}>
      <ol className="two-factor-steps">
        <li>Open your authenticator app and add an account.</li>
        <li>Scan this QR code, or enter the key by hand.</li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      <div className="two-factor-scan">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {qr ? <img src={qr} alt="QR code for your authenticator app" width={200} height={200} /> : null}
        <div className="two-factor-key">
          <span>Key</span>
          <code>{groupKey(secret)}</code>
        </div>
      </div>
      <TextField
        id="two-factor-setup-code"
        label="Code from the app"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={7}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={error || undefined}
        required
        className="two-factor-code-field"
      />
      <div className="two-factor-actions">
        <Button variant="primary" type="submit" disabled={busy || code.replace(/\s/g, '').length !== 6}>
          Turn on
        </Button>
        <Button variant="ghost" type="button" onClick={start} disabled={busy}>
          New QR code
        </Button>
      </div>
    </form>
  );
}

/** The sign-in step: a code from the app, or a recovery code. */
export function TwoFactorCodeStep({ onDone }: { onDone: (info: { recoveryCodesLeft: number; usedRecovery: boolean }) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await withFormPending(async () => {
        const r = await confirmSignInCodeAction(code);
        if (!r.ok) return setError(r.error);
        onDone({ recoveryCodesLeft: r.recoveryCodesLeft, usedRecovery: r.usedRecovery });
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="two-factor-step" onSubmit={submit}>
      <TextField
        id="two-factor-code"
        label={recovery ? 'Recovery code' : 'Code from your authenticator app'}
        inputMode={recovery ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        autoFocus
        maxLength={recovery ? 12 : 7}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={error || undefined}
        help={recovery ? 'One of the codes you saved, like K7QM-3XRA. Each works once.' : undefined}
        required
      />
      <Button variant="primary" type="submit" disabled={busy || !code.trim()} className="auth-submit">
        Confirm
      </Button>
      <button
        type="button"
        className="auth-link"
        onClick={() => {
          setRecovery(!recovery);
          setCode('');
          setError('');
        }}
      >
        {recovery ? 'Use the authenticator app instead' : 'Use a recovery code'}
      </button>
    </form>
  );
}
