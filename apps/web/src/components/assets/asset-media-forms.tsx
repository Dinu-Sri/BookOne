'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { addAssetFiles, removeAssetFile, retagAsset, type AssetFile } from '@/app/actions/asset-media';
import { pushStatusToast } from '@/components/layout/status-toast';
import { Button } from '@/components/ui/bookone-ui';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { code128Svg } from '@/lib/asset-tracking';
import { toQrDataUrl } from '@/lib/qr-dataurl';
import { useOperationKey } from '@/lib/use-operation-key';

function Message({ error }: { error: string | null }) {
  return error ? (
    <p className="field-error asset-msg" role="alert">
      {error}
    </p>
  ) : null;
}

/** The asset's label: QR code (a link to /a/<code>, sign-in required) and the Code 128 barcode of its tag; print or replace it. */
export function AssetLabelPanel({ assetId, tag, code, canWrite, replaced }: { assetId: string; tag: string; code: string | null; canWrite: boolean; replaced: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [qr, setQr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [key, renew] = useOperationKey();
  useEffect(() => {
    if (code) void toQrDataUrl(`${window.location.origin}/a/${code}`).then(setQr);
  }, [code]);

  function save() {
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await retagAsset({ assetId, reason: reason || undefined, operationKey: key });
        if (!r.ok) return setError(r.error);
        renew();
        setOpen(false);
        setReason('');
        pushStatusToast({ kind: 'success', message: `New label code for ${tag}. Print the label and stick it over the old one.` });
        router.refresh();
      });
    });
  }

  return (
    <section className="ux-card asset-label-card" aria-label="Label">
      <div className="ux-card-head">
        <h2>Label</h2>
        <span>Scan the QR code with a phone to open this asset</span>
      </div>
      {replaced ? (
        <p className="asset-notice" role="status">
          The label you scanned was replaced by a newer one. Print the current label if the old one is still on the asset.
        </p>
      ) : null}
      <div className="asset-label-preview">
        {qr ? <img src={qr} alt={`QR code of ${tag}`} width={112} height={112} /> : <span className="asset-label-qr-empty" aria-hidden />}
        <div className="asset-label-text">
          <strong>{tag}</strong>
          <span className="asset-barcode" dangerouslySetInnerHTML={{ __html: code128Svg(tag) }} />
        </div>
      </div>
      <div className="asset-where-actions asset-media-actions">
        <Link className={`button ${open ? 'secondary' : 'primary'}`} href={`/assets/labels?ids=${assetId}`}>
          Print label
        </Link>
        {canWrite ? (
          <Button type="button" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
            New label
          </Button>
        ) : null}
      </div>
      {open ? (
        <div className="asset-media-form">
          <p className="asset-muted">A new QR code is made for this asset. The tag {tag} stays; the old label still opens the asset, marked as replaced.</p>
          <TextField id="retag-reason" label="Why" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="For example: label damaged" />
          <Message error={error} />
          <div className="asset-where-actions asset-media-actions">
            <Button type="button" variant="primary" onClick={save} disabled={pending}>
              Make new label
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Photos and documents (invoice, warranty, manual) of the asset; each one added goes into its history. */
export function AssetFilesPanel({ assetId, files, canWrite }: { assetId: string; files: AssetFile[]; canWrite: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<'photo' | 'document'>('photo');
  const [note, setNote] = useState('');
  const [chosen, setChosen] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [key, renew] = useOperationKey();
  const [removing, setRemoving] = useState<AssetFile | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const photos = files.filter((f) => f.kind === 'photo');
  const documents = files.filter((f) => f.kind === 'document');

  function upload() {
    setError(null);
    if (chosen.length === 0) return setError('Choose a file first.');
    const form = new FormData();
    form.set('assetId', assetId);
    form.set('kind', kind);
    form.set('note', note);
    form.set('operationKey', key);
    for (const f of chosen) form.append('files', f);
    start(() => {
      void withFormPending(async () => {
        const r = await addAssetFiles(form);
        if (!r.ok) return setError(r.error);
        renew();
        setChosen([]);
        setNote('');
        if (input.current) input.current.value = '';
        pushStatusToast({ kind: 'success', message: r.added === 1 ? 'File added.' : `${r.added} files added.` });
        router.refresh();
      });
    });
  }

  function remove() {
    const f = removing;
    if (!f) return;
    start(() => {
      void withFormPending(async () => {
        const r = await removeAssetFile({ fileId: f.id });
        setRemoving(null);
        if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
        router.refresh();
      });
    });
  }

  return (
    <section className="ux-card" aria-label="Photos and files">
      <div className="ux-card-head">
        <h2>Photos and files</h2>
        <span>{files.length === 0 ? 'None yet' : `${photos.length} photos · ${documents.length} files`}</span>
      </div>
      {photos.length ? (
        <ul className="asset-photos">
          {photos.map((f) => (
            <li key={f.id}>
              <a href={f.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url} alt={f.note || f.fileName} loading="lazy" />
              </a>
              <span className="asset-photo-caption">{f.note || f.fileName}</span>
              {canWrite ? (
                <button type="button" className="asset-link-button" onClick={() => setRemoving(f)} disabled={pending}>
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {documents.length ? (
        <ul className="asset-files">
          {documents.map((f) => (
            <li key={f.id}>
              <a href={f.url} target="_blank" rel="noreferrer">
                {f.fileName}
              </a>
              <span className="asset-muted">
                {kb(f.sizeBytes)} · {f.createdAt.slice(0, 10)}
                {f.note ? ` · ${f.note}` : ''}
              </span>
              <a className="asset-link-button" href={`${f.url}?download=1`}>
                Download
              </a>
              {canWrite ? (
                <button type="button" className="asset-link-button" onClick={() => setRemoving(f)} disabled={pending}>
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {files.length === 0 && !canWrite ? <p className="ux-empty">No photos or files yet.</p> : null}
      {canWrite ? (
        <div className="asset-upload">
          <div className="asset-grid asset-grid-2">
            <SelectField
              id="asset-file-kind"
              label="Add"
              value={kind}
              onChange={(v) => setKind(v === 'document' ? 'document' : 'photo')}
              options={[
                { value: 'photo', label: 'Photos' },
                { value: 'document', label: 'Documents (PDF or image)' },
              ]}
            />
            <TextField id="asset-file-note" label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="For example: warranty card" />
          </div>
          <div
            className={`asset-drop ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              setChosen(Array.from(e.dataTransfer.files ?? []));
            }}
          >
            <div className="asset-drop-text">
              <strong>{chosen.length ? (chosen.length === 1 ? chosen[0]!.name : `${chosen.length} files chosen`) : kind === 'photo' ? 'Drop photos here' : 'Drop files here'}</strong>
              <span>{chosen.length ? kb(chosen.reduce((n, f) => n + f.size, 0)) : 'or choose them; on a phone the camera opens'}</span>
            </div>
            <div className="asset-drop-actions">
              <Button type="button" variant="secondary" onClick={() => input.current?.click()}>
                {kind === 'photo' ? 'Choose photos' : 'Choose files'}
              </Button>
              {chosen.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setChosen([]);
                    if (input.current) input.current.value = '';
                  }}
                >
                  Clear
                </Button>
              ) : null}
              <Button type="button" variant="primary" onClick={upload} disabled={pending || chosen.length === 0}>
                {chosen.length > 1 ? `Add ${chosen.length} files` : 'Add'}
              </Button>
            </div>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              aria-label={kind === 'photo' ? 'Choose photos' : 'Choose documents'}
              accept={kind === 'photo' ? 'image/*' : 'application/pdf,image/*'}
              capture={kind === 'photo' ? 'environment' : undefined}
              onChange={(e) => setChosen(Array.from(e.target.files ?? []))}
            />
          </div>
          <p className="asset-muted">Up to 10 at a time, 12 MB each. Photos are turned upright and made smaller; documents are kept as they are.</p>
          <Message error={error} />
        </div>
      ) : null}
      <ConfirmDialog
        open={Boolean(removing)}
        title={`Take ${removing?.fileName ?? ''} off this asset?`}
        message="It is no longer shown here; the record that it was added stays in the asset's history."
        confirmLabel="Remove"
        tone="danger"
        busy={pending}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
    </section>
  );
}
