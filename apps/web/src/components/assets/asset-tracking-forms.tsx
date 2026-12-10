'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { assignAsset, moveAsset, returnAsset, saveAssetArea, saveAssetDepartment, signingLink, type AssetPlaces } from '@/app/actions/asset-tracking';
import { pushStatusToast } from '@/components/layout/status-toast';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { moveScope } from '@/lib/asset-tracking';
import { toQrDataUrl } from '@/lib/qr-dataurl';
import { useOperationKey } from '@/lib/use-operation-key';

export type WhereAsset = {
  id: string;
  tag: string;
  acquiredOn: string;
  brandId: string | null;
  brand: string | null;
  locationId: string | null;
  location: string | null;
  areaId: string | null;
  area: string | null;
  custodian: string | null;
  custodianPartyId: string | null;
  custodianDepartmentId: string | null;
  assignedOn: string | null;
  acceptance: 'none' | 'waiting' | 'signed';
  cost: number;
  accumulated: number;
};

function Message({ error }: { error: string | null }) {
  return error ? (
    <p className="field-error asset-msg" role="alert">
      {error}
    </p>
  ) : null;
}

/** The link the custodian opens on their phone, as text to copy and as a QR code to scan. */
export function SigningLink({ tenantId, token, custodian }: { tenantId: string; token: string; custodian: string | null }) {
  const [url, setUrl] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    const u = `${window.location.origin}/accept/${tenantId}/${token}`;
    setUrl(u);
    void toQrDataUrl(u).then(setQr);
  }, [tenantId, token]);
  return (
    <div className="asset-signing" role="status">
      {qr ? <img src={qr} alt="QR code of the signing link" width={128} height={128} /> : null}
      <div className="asset-signing-text">
        <strong>{custodian ? `${custodian} signs on their phone` : 'Signing link'}</strong>
        <span>Scan the code with their phone, or send them the link. It works for 7 days and only once.</span>
        <code className="asset-signing-url">{url}</code>
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(url).then(() => pushStatusToast({ kind: 'success', message: 'Signing link copied.' }));
            }}
          >
            Copy link
          </Button>
        </div>
      </div>
    </div>
  );
}

type Mode = 'move' | 'assign' | 'return' | null;

/**
 * Where the asset is and who has it, with Move, Assign and Return (docs/ASSETS_MODULE_DESIGN.md section 5). A move to another
 * brand says, before it is saved, that it posts the brand transfer entry and what it moves.
 */
export function AssetWherePanel({
  asset,
  places,
  tenantId,
  canWrite,
  today,
}: {
  asset: WhereAsset;
  places: AssetPlaces;
  tenantId: string;
  canWrite: boolean;
  today: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<Mode>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [on, setOn] = useState(today);
  const [note, setNote] = useState('');
  const [locationId, setLocationId] = useState(asset.locationId ?? '');
  const [areaId, setAreaId] = useState(asset.areaId ?? '');
  const [brandId, setBrandId] = useState(asset.brandId ?? '');
  const [holder, setHolder] = useState('');
  const [askSignature, setAskSignature] = useState(true);
  const [key, renew] = useOperationKey();

  const location = places.locations.find((l) => l.id === locationId) ?? null;
  const targetBrand = location?.brandId ?? (brandId || null);
  const scope = moveScope({ brandId: asset.brandId, locationId: asset.locationId, areaId: asset.areaId }, { brandId: targetBrand, locationId: locationId || null, areaId: areaId || null });
  const brandName = (id: string | null) => (id ? (places.brands.find((b) => b.id === id)?.name ?? 'another brand') : 'no brand');
  const areas = places.areas.filter((a) => a.locationId === locationId);
  const holderIsPerson = holder.startsWith('p:');

  function open(next: Mode) {
    setMode(mode === next ? null : next);
    setError(null);
    setNote('');
    setOn(today);
    renew();
  }

  function finish(message: string) {
    pushStatusToast({ kind: 'success', message });
    setMode(null);
    renew();
    router.refresh();
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        if (mode === 'move') {
          const r = await moveAsset({
            assetId: asset.id,
            date: on,
            locationId: locationId || null,
            areaId: areaId || null,
            ...(location?.brandId ? {} : { brandId: brandId || null }),
            note,
            operationKey: key,
          });
          if (!r.ok) return setError(r.error);
          finish(r.transactionId ? `${asset.tag} moved; the brand transfer entry is posted.` : `${asset.tag} moved.`);
        } else if (mode === 'assign') {
          if (!holder) return setError('Choose who gets it.');
          const r = await assignAsset({
            assetId: asset.id,
            date: on,
            ...(holderIsPerson ? { partyId: holder.slice(2) } : { departmentId: holder.slice(2) }),
            askSignature,
            note,
            operationKey: key,
          });
          if (!r.ok) return setError(r.error);
          setToken(r.token);
          finish(`${asset.tag} assigned.`);
        } else if (mode === 'return') {
          const r = await returnAsset({ assetId: asset.id, date: on, note, operationKey: key });
          if (!r.ok) return setError(r.error);
          finish(`${asset.tag} returned.`);
        }
      });
    });
  }

  function showLink() {
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await signingLink(asset.id);
        if (!r.ok) return setError(r.error);
        setToken(r.token);
      });
    });
  }

  const where = [asset.location, asset.area].filter(Boolean).join(' · ');

  return (
    <section className="ux-card" id="where" aria-label="Where and who">
      <div className="ux-card-head">
        <h2>Where and who</h2>
        <span>Moves inside a brand post nothing; a move to another brand posts its transfer entry</span>
      </div>
      <dl className="asset-where">
        <div>
          <dt>Brand</dt>
          <dd>{asset.brand ?? 'No brand'}</dd>
        </div>
        <div>
          <dt>Where</dt>
          <dd>{where || 'Not placed yet'}</dd>
        </div>
        <div>
          <dt>With</dt>
          <dd>
            {asset.custodian ?? 'No one'}
            {asset.custodian && asset.assignedOn ? <span className="asset-sub"> since {asset.assignedOn}</span> : null}{' '}
            {asset.acceptance === 'signed' ? <Badge tone="success">Signed for</Badge> : asset.acceptance === 'waiting' ? <Badge tone="warning">Waiting for signature</Badge> : null}
          </dd>
        </div>
      </dl>
      {token ? (
        <div className="ux-card-body">
          <SigningLink tenantId={tenantId} token={token} custodian={asset.custodian} />
        </div>
      ) : null}
      {canWrite ? (
        <div className="ux-card-foot asset-where-actions">
          <Button type="button" variant="secondary" className={mode === 'move' ? 'is-on' : ''} aria-pressed={mode === 'move'} onClick={() => open('move')} aria-expanded={mode === 'move'}>
            Move
          </Button>
          <Button type="button" variant="secondary" className={mode === 'assign' ? 'is-on' : ''} aria-pressed={mode === 'assign'} onClick={() => open('assign')} aria-expanded={mode === 'assign'}>
            {asset.custodian ? 'Assign to someone else' : 'Assign'}
          </Button>
          {asset.custodian ? (
            <Button type="button" variant="secondary" className={mode === 'return' ? 'is-on' : ''} aria-pressed={mode === 'return'} onClick={() => open('return')} aria-expanded={mode === 'return'}>
              Return
            </Button>
          ) : null}
          {asset.acceptance === 'waiting' && !token ? (
            <Button type="button" variant="ghost" onClick={showLink} disabled={pending}>
              Show signing link
            </Button>
          ) : null}
        </div>
      ) : null}
      {mode ? (
        <form onSubmit={submit} aria-label={mode === 'move' ? 'Move' : mode === 'assign' ? 'Assign' : 'Return'}>
          <div className="ux-card-body ux-form-grid asset-grid">
            {mode === 'move' ? (
              <>
                <SelectField
                  id="move-location"
                  label="Location"
                  value={locationId}
                  onChange={(v) => {
                    setLocationId(v);
                    setAreaId('');
                  }}
                  searchable
                  options={[{ value: '', label: 'No location' }, ...places.locations.map((l) => ({ value: l.id, label: l.brand ? `${l.name} · ${l.brand}` : l.name }))]}
                  emptyReason="Add locations in Company → Locations."
                />
                <SelectField
                  id="move-area"
                  label="Area"
                  value={areaId}
                  onChange={setAreaId}
                  options={[{ value: '', label: 'No area' }, ...areas.map((a) => ({ value: a.id, label: a.name }))]}
                  disabled={!locationId}
                  disabledReason="Choose a location first."
                  help={locationId && !areas.length ? 'This location has no areas yet (Areas and departments).' : undefined}
                />
                {location?.brandId ? (
                  <TextField id="move-brand" label="Brand" value={location.brand ?? ''} readOnly help="The location's brand." />
                ) : (
                  <SelectField
                    id="move-brand"
                    label="Brand"
                    value={brandId}
                    onChange={setBrandId}
                    options={[{ value: '', label: 'No brand' }, ...places.brands.map((b) => ({ value: b.id, label: b.name }))]}
                  />
                )}
              </>
            ) : null}
            {mode === 'assign' ? (
              <>
                <SelectField
                  id="assign-to"
                  label="Give to"
                  value={holder}
                  onChange={setHolder}
                  searchable
                  placeholder="Staff member or department"
                  options={[
                    ...places.staff.map((p) => ({ value: `p:${p.id}`, label: p.name })),
                    ...places.departments.map((d) => ({ value: `d:${d.id}`, label: `${d.name} (department)` })),
                  ]}
                  emptyReason="Add a contact marked as staff, or a department in Areas and departments."
                />
                <label className="asset-check">
                  <input type="checkbox" checked={askSignature} onChange={(e) => setAskSignature(e.target.checked)} />
                  <span>Ask them to sign for it on their phone</span>
                </label>
              </>
            ) : null}
            <DateField id={`${mode}-date`} label="Date" value={on} onChange={setOn} min={asset.acquiredOn} />
            <TextField id={`${mode}-note`} label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Optional: why" />
          </div>
          {mode === 'move' && scope === 'brand' ? (
            <p className="asset-note asset-transfer-note" role="status">
              Moving from {brandName(asset.brandId)} to {brandName(targetBrand)} posts a brand transfer entry dated {on}: cost {formatLKR2(asset.cost)}
              {asset.accumulated > 0 ? ` and depreciation to date ${formatLKR2(asset.accumulated)}` : ''} move to {brandName(targetBrand)}. The company total does not change;
              from next month its depreciation is charged to {brandName(targetBrand)}.
            </p>
          ) : null}
          <Message error={error} />
          <div className="ux-card-foot">
            <Button type="button" variant="ghost" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={pending || (mode === 'move' && scope === 'none')}>
              {mode === 'move' ? (scope === 'brand' ? 'Move and post the transfer' : 'Move') : mode === 'assign' ? 'Assign' : 'Return'}
            </Button>
          </div>
        </form>
      ) : null}
      {!mode ? <Message error={error} /> : null}
    </section>
  );
}

/** Add an area to a location, or a department: one line above its list, with the list's one primary button. */
export function PlaceAddForm({ kind, locations }: { kind: 'area' | 'department'; locations: { id: string; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [locationId, setLocationId] = useState(locations[0]?.id ?? '');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = kind === 'area' ? await saveAssetArea({ locationId, name }) : await saveAssetDepartment({ name });
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: kind === 'area' ? `Area ${name} added.` : `Department ${name} added.` });
        setName('');
        router.refresh();
      });
    });
  }

  return (
    <form className="asset-inline-add" onSubmit={save} aria-label={kind === 'area' ? 'Add an area' : 'Add a department'}>
      {kind === 'area' ? (
        <SelectField
          id="area-location"
          label="Location"
          value={locationId}
          onChange={setLocationId}
          searchable
          options={locations.map((l) => ({ value: l.id, label: l.name }))}
          emptyReason="Add locations in Company → Locations first."
        />
      ) : null}
      <TextField
        id={`${kind}-name`}
        label={kind === 'area' ? 'New area' : 'New department'}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={80}
        placeholder={kind === 'area' ? 'e.g. Floor 2, Server room' : 'e.g. Workshop'}
      />
      <Button type="submit" variant="primary" disabled={pending || !name.trim() || (kind === 'area' && !locationId)}>
        {kind === 'area' ? 'Add area' : 'Add department'}
      </Button>
      <Message error={error} />
    </form>
  );
}
