'use client';

import { useRef } from 'react';
import { Button } from '@/components/ui/bookone-ui';

/** Screenshots and papers for a ticket: up to five files, each up to 12 MB. */
export function TicketFiles({ id, files, onPick }: { id: string; files: File[]; onPick: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="field">
      <label htmlFor={id}>Files (optional)</label>
      <div className="hub-file">
        <Button type="button" variant="secondary" onClick={() => input.current?.click()}>
          Choose files
        </Button>
        <span className="muted-line">{files.length ? files.map((f) => f.name).join(', ') : 'Screenshots help most. PDF, JPG, PNG or WebP, up to 5 files of 12 MB'}</span>
        {files.length ? (
          <Button type="button" variant="ghost" onClick={() => onPick([])}>
            Clear
          </Button>
        ) : null}
      </div>
      <input
        id={id}
        ref={input}
        type="file"
        multiple
        hidden
        accept="application/pdf,image/jpeg,image/png,image/webp"
        onChange={(e) => {
          onPick([...(e.target.files ?? [])].slice(0, 5));
          e.target.value = '';
        }}
      />
    </div>
  );
}
