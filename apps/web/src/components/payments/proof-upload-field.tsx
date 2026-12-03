'use client';

import { Paperclip } from 'lucide-react';
import { useRef, useState } from 'react';
import { uploadReceipt } from '@/app/actions/upload-receipt';
import { Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';

export type Proof = { key: string; name: string };

/** One attached file, such as a letter from the payer. Uses the same private storage as receipts. */
export function ProofUploadField({ id, label, required, value, onChange }: { id: string; label: string; required?: boolean; value: Proof | null; onChange: (proof: Proof | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    await withFormPending(async () => {
      const data = new FormData();
      data.append('file', file);
      const result = await uploadReceipt(data).catch(() => null);
      if (result?.ok && result.receiptRef) onChange({ key: result.receiptRef, name: file.name });
      else setError(result?.error ?? 'The file was not uploaded. Try again.');
    });
  }

  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {required ? (
          <span className="field-required" aria-hidden>
            {' '}
            *
          </span>
        ) : null}
      </label>
      <input
        ref={input}
        id={id}
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = '';
        }}
      />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button variant="secondary" type="button" onClick={() => input.current?.click()}>
          <Paperclip size={16} aria-hidden /> {value ? 'Change file' : 'Attach file'}
        </Button>
        {value ? (
          <>
            <span>{value.name}</span>
            <Button variant="ghost" type="button" onClick={() => onChange(null)}>
              Remove
            </Button>
          </>
        ) : (
          <span className="field-help">A photo or PDF, up to 10 MB.</span>
        )}
      </div>
      {error ? (
        <p className="form-error inline" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
