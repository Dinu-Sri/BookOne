'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { BrandLockup } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { GlossLabel } from '@/components/ui/gloss-label';
import { SiToggle } from '@/components/ui/si-toggle';
import { completeEntityOnboarding } from '@/app/actions/entity-onboarding';
import { gloss, readSiGlossPreference, writeSiGlossPreference } from '@/lib/si-gloss';
import type { CapabilityTier } from '@/lib/entity-kind';
import { SelectField } from '@/components/ui/select-field';
import { BUSINESS_SECTORS } from '@/lib/third-party-rules';

type Bucket = 'personal' | 'sole_prop' | 'company';

export function OnboardingClient() {
  const router = useRouter();
  const [si, setSi] = useState(false);
  const [bucket, setBucket] = useState<Bucket | null>(null);
  const [soleTier, setSoleTier] = useState<CapabilityTier>('lite');
  const [sector, setSector] = useState('general');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setSi(readSiGlossPreference());
  }, []);

  function pick(b: Bucket) {
    setBucket(b);
    setError('');
  }

  function submit() {
    if (!bucket) {
      setError('Choose one option to continue.');
      return;
    }
    startTransition(() => {
      void withFormPending(async () => {
        const res = await completeEntityOnboarding({
          entityKind: bucket,
          capabilityTier: bucket === 'sole_prop' ? soleTier : undefined,
          businessSector: bucket === 'personal' ? undefined : sector,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        router.push(res.homePath);
        router.refresh();
      });
    });
  }

  return (
    <div className={`onboard-page ${si ? 'si-gloss-on' : ''}`}>
      <div className="onboard-wrap">
        <BrandLockup />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <h1>What are you using BookOne for?</h1>
          <SiToggle
            on={si}
            onChange={(n) => {
              setSi(n);
              writeSiGlossPreference(n);
            }}
          />
        </div>
        <p className="onboard-lead">
          Pick one. You can grow later (e.g. personal → business). This takes a few seconds.
        </p>

        <div className="onboard-grid">
          <button
            type="button"
            className={`onboard-tile ${bucket === 'personal' ? 'active' : ''}`}
            onClick={() => pick('personal')}
          >
            <span className="emoji">👤</span>
            <strong>
              <GlossLabel k="personal" si={si} />
            </strong>
            <span>My money & tax — income, expenses, loans. Simple like Excel.</span>
          </button>
          <button
            type="button"
            className={`onboard-tile ${bucket === 'sole_prop' ? 'active' : ''}`}
            onClick={() => pick('sole_prop')}
          >
            <span className="emoji">🏪</span>
            <strong>
              <GlossLabel k="business" si={si} /> · <GlossLabel k="sole_prop" si={si} />
            </strong>
            <span>Me + my shop. Personal and business books together for tax.</span>
          </button>
          <button
            type="button"
            className={`onboard-tile ${bucket === 'company' ? 'active' : ''}`}
            onClick={() => pick('company')}
          >
            <span className="emoji">🏢</span>
            <strong>
              <GlossLabel k="company" si={si} /> (Pvt Ltd)
            </strong>
            <span>Company books — sales, purchase, banking, tax. Stock and POS are added on a higher plan.</span>
          </button>
        </div>

        {bucket === 'sole_prop' ? (
          <div className="onboard-grid" style={{ marginTop: 4 }}>
            <button
              type="button"
              className={`onboard-tile ${soleTier === 'lite' ? 'active' : ''}`}
              onClick={() => setSoleTier('lite')}
            >
              <strong>Start simple</strong>
              <span>Cashbook + lite invoice. No stock/POS yet.</span>
            </button>
            <button
              type="button"
              className={`onboard-tile ${soleTier === 'full' ? 'active' : ''}`}
              onClick={() => setSoleTier('full')}
            >
              <strong>I need stock / POS</strong>
              <span>Turn on full business modules now.</span>
            </button>
          </div>
        ) : null}

        {bucket && bucket !== 'personal' ? (
          <div style={{ marginTop: 16, maxWidth: 420 }}>
            <SelectField
              id="onboard-sector"
              label="What does the business do?"
              value={sector}
              onChange={setSector}
              options={[...BUSINESS_SECTORS]}
              help="You can change this later in Company details."
            />
          </div>
        ) : null}

        {error ? <p className="onboard-error">{error}</p> : null}

        <div className="onboard-actions">
          <button type="button" className="onboard-continue" disabled={pending || !bucket} onClick={submit}>
            {pending ? 'Saving…' : gloss('continue', si)}
          </button>
        </div>
      </div>
    </div>
  );
}
