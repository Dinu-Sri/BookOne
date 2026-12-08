'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { reviewerLogin } from '@/app/actions/review-portal';
import { BrandLockup, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { TextField } from '@/components/ui/text-field';

export function ReviewLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const res = await withFormPending(() => reviewerLogin({ email, password }));
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.replace('/review');
    router.refresh();
  }

  return (
    <main className="auth-page">
      <section className="auth-panel">
        <div className="auth-brand">
          <BrandLockup />
        </div>
        <form className="auth-card" onSubmit={submit} data-testid="review-login-form">
          <h1 style={{ margin: 0, fontSize: 20 }}>Expert review</h1>
          <p className="ux-muted" style={{ margin: 0 }}>
            Sign in with the email you were invited on. The first time, use the temporary password from the invitation.
          </p>
          <TextField id="review-email" label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <TextField
            id="review-password"
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="primary" disabled={busy}>
            Sign in
          </Button>
          <p className="auth-terms">This sign-in is only for invited accounting experts. Company users sign in at the main BookOne login.</p>
        </form>
      </section>
    </main>
  );
}
