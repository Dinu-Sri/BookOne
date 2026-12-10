'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { acceptAssets } from '@/app/actions/asset-tracking';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { TextField } from '@/components/ui/text-field';

/** Name and a drawn signature, on the custodian's phone (owner decision 2026-12-10). */
export function AcceptForm({ tenantId, token, custodian }: { tenantId: string; token: string; custodian: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [drawn, setDrawn] = useState(false);
  const [name, setName] = useState(custodian);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const scale = window.devicePixelRatio || 1;
    const rect = c.getBoundingClientRect();
    c.width = Math.round(rect.width * scale);
    c.height = Math.round(rect.height * scale);
    const ctx = c.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = e.currentTarget.getContext('2d')!;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext('2d')!;
    const p = point(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setDrawn(true);
  }
  function clear() {
    const c = canvas.current;
    if (!c) return;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setDrawn(false);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!drawn) return setError('Sign in the box first.');
    const signature = canvas.current!.toDataURL('image/png');
    start(() => {
      void withFormPending(async () => {
        const r = await acceptAssets({ tenantId, token, signerName: name, signature });
        if (!r.ok) return setError(r.error);
        setDone(true);
      });
    });
  }

  if (done) {
    return (
      <p className="accept-done" role="status">
        Thank you, {name}. Your signature is saved with these items. You can close this page.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="accept-form" aria-label="Sign for the items">
      <TextField id="accept-name" label="Your name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" required />
      <div className="field">
        <label htmlFor="accept-pad">Sign here</label>
        <canvas
          id="accept-pad"
          ref={canvas}
          className="accept-pad"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => (drawing.current = false)}
          onPointerCancel={() => (drawing.current = false)}
          aria-label="Signature box: draw your signature with your finger"
        />
      </div>
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="accept-actions">
        <Button type="button" variant="ghost" onClick={clear}>
          Clear
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          I have received these items
        </Button>
      </div>
    </form>
  );
}
