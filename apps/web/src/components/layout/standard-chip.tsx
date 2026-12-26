'use client';

import { useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Landmark } from 'lucide-react';
import type { StandardNote } from '@bookone/accounting';
import { useDismiss } from '@/components/ui/use-dismiss';

/** "Follows LKAS 2": which standard or law this screen follows. A click says what BookOne does about it. */
export function StandardChip({ note, more = false }: { note: StandardNote; more?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useDismiss(open, () => setOpen(false), root);
  return (
    <div className="std-chip" ref={root}>
      <button type="button" aria-expanded={open} aria-controls={id} aria-label={`Follows ${note.short}`} onClick={() => setOpen(!open)}>
        <Landmark size={14} aria-hidden />
        <span>
          Follows <strong>{note.short}</strong>
        </span>
      </button>
      {open ? (
        <div id={id} className="std-chip-card" role="note">
          <strong>{note.full}</strong>
          <p>{note.text}</p>
          {more ? <Link href="/company/accounting">All standards your company follows</Link> : null}
        </div>
      ) : null}
    </div>
  );
}
