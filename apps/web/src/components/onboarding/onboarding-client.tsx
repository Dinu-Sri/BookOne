'use client';

import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Store, Wallet } from 'lucide-react';
import { Badge, BrandLockup } from '@/components/ui/bookone-ui';
import { isOnboardingBucketOpen, type OnboardingBucket } from '@/lib/onboarding-availability';
import { withFormPending } from '@/components/ui/form-busy';
import { GlossLabel } from '@/components/ui/gloss-label';
import { SiToggle } from '@/components/ui/si-toggle';
import { completeEntityOnboarding } from '@/app/actions/entity-onboarding';
import { gloss, readSiGlossPreference, writeSiGlossPreference } from '@/lib/si-gloss';
import type { CapabilityTier } from '@/lib/entity-kind';
import { SelectField } from '@/components/ui/select-field';
import { BUSINESS_SECTORS } from '@/lib/third-party-rules';

type Bucket = OnboardingBucket;

function OnboardTile({
  bucket,
  active,
  onPick,
  icon,
  title,
  description,
}: {
  bucket: Bucket;
  active: boolean;
  onPick: (b: Bucket) => void;
  icon: ReactNode;
  title: ReactNode;
  description: string;
}) {
  const open = isOnboardingBucketOpen(bucket);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-disabled={!open || undefined}
      disabled={!open}
      className={`onboard-tile ${active ? 'active' : ''} ${open ? '' : 'is-soon'}`.trim()}
      onClick={() => onPick(bucket)}
    >
      <span className="onboard-tile-head">
        <span className="onboard-tile-icon">{icon}</span>
        {open ? null : <Badge tone="neutral">Coming soon</Badge>}
      </span>
      <strong>{title}</strong>
      <span className="onboard-tile-desc">{description}</span>
    </button>
  );
}

/** `accessEndedName`: a partner's person whose access to a client just ended, and who has no books of its own yet. */
export function OnboardingClient({ accessEndedName = null }: { accessEndedName?: string | null } = {}) {
  const router = useRouter();
  const [si, setSi] = useState(false);
  const [bucket, setBucket] = useState<Bucket | null>('company');
  const [soleTier, setSoleTier] = useState<CapabilityTier>('lite');
  const [sector, setSector] = useState('general');
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setSi(readSiGlossPreference());
  }, []);

  function pick(b: Bucket) {
    if (!isOnboardingBucketOpen(b)) return;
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
        {accessEndedName ? (
          <div className="access-banner is-info onboard-access-ended" role="status">
            <strong>Your access to {accessEndedName} has ended.</strong>{' '}
            <span>
              Back to your clients in the <a href="/hub/clients">Partner Hub</a>, or set up your own books below.
            </span>
          </div>
        ) : null}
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
          Company books are open now. Personal finance and sole proprietor books are coming soon.
        </p>

        <div className="onboard-grid" role="radiogroup" aria-label="What are you using BookOne for?">
          <OnboardTile
            bucket="personal"
            active={bucket === 'personal'}
            onPick={pick}
            icon={<Wallet size={22} strokeWidth={1.75} aria-hidden />}
            title={<GlossLabel k="personal" si={si} />}
            description="My money & tax — income, expenses, loans. Simple like Excel."
          />
          <OnboardTile
            bucket="sole_prop"
            active={bucket === 'sole_prop'}
            onPick={pick}
            icon={<Store size={22} strokeWidth={1.75} aria-hidden />}
            title={
              <>
                <GlossLabel k="business" si={si} /> · <GlossLabel k="sole_prop" si={si} />
              </>
            }
            description="Me + my shop. Personal and business books together for tax."
          />
          <OnboardTile
            bucket="company"
            active={bucket === 'company'}
            onPick={pick}
            icon={<Building2 size={22} strokeWidth={1.75} aria-hidden />}
            title={
              <>
                <GlossLabel k="company" si={si} /> (Pvt Ltd)
              </>
            }
            description="Company books — sales, purchase, banking, tax. Stock and POS are added on a higher plan."
          />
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
