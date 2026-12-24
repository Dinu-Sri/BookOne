'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { TICKET_CATEGORY, TICKET_PRIORITY } from '@bookone/partners';
import { raiseTicketAction } from '@/app/actions/support';
import { TicketFiles } from '@/components/support/ticket-files';
import { useSupportWrite } from '@/components/support/use-write';
import { Button } from '@/components/ui/bookone-ui';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';

/** Get help → New ticket, and Partner Hub → Tickets → New ticket for a company the partner supports (design 10.4). */
export function TicketForm({ side, base, companies, page, partnerName, viaReseller = false }: { side: 'company' | 'partner'; base: string; companies?: { value: string; label: string }[]; page?: string; partnerName: string | null; viaReseller?: boolean }) {
  const router = useRouter();
  const { write, busy } = useSupportWrite();
  const [tenantId, setTenantId] = useState(companies?.[0]?.value ?? '');
  const [category, setCategory] = useState('how_to');
  const [priority, setPriority] = useState('normal');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [recordingUrl, setRecordingUrl] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const toBookOne = (category === 'billing' && !viaReseller) || category === 'partner' || !partnerName;
  return (
    <form
      className="ux-card support-form"
      aria-label="New ticket"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData();
        for (const [k, v] of Object.entries({ side, tenantId, category, priority, subject, description, recordingUrl, page: page ?? '' })) fd.set(k, v);
        for (const f of files) fd.append('files', f);
        void write(raiseTicketAction, fd, (r) => router.push(r.id ? `${base}/${r.id}` : base));
      }}
    >
      <div className="ux-card-head">
        <h2>New ticket</h2>
        <span>{side === 'partner' ? 'For a company you support or bill' : toBookOne ? 'BookOne support answers this' : `${partnerName}, your ${viaReseller ? 'reseller' : 'support partner'}, answers this`}</span>
      </div>
      <div className="ux-card-body stack" style={{ gap: 12 }}>
        <div className="hub-grid">
          {side === 'partner' ? <SelectField id="ticket-company" label="Company" value={tenantId} onChange={setTenantId} options={companies ?? []} searchable /> : null}
          <SelectField
            id="ticket-category"
            label="About"
            value={category}
            onChange={setCategory}
            options={Object.entries(TICKET_CATEGORY)
              .filter(([value]) => value !== 'partner' || (side === 'company' && partnerName))
              .map(([value, label]) => ({ value, label }))}
          />
          <SelectField
            id="ticket-priority"
            label="How urgent"
            value={priority}
            onChange={setPriority}
            options={Object.entries(TICKET_PRIORITY).map(([value, p]) => ({ value, label: p.label, description: p.hint }))}
            help={TICKET_PRIORITY[priority]?.hint}
          />
        </div>
        <TextField id="ticket-subject" label="In a few words" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} required />
        <TextAreaField id="ticket-description" label="What happens, and what you expected" value={description} onChange={(e) => setDescription(e.target.value)} rows={6} maxLength={8000} required help="Never write a password here. Nobody at BookOne or your support partner asks for one." />
        <TicketFiles id="ticket-files" files={files} onPick={setFiles} />
        <TextField id="ticket-recording" label="Link to a screen recording (optional)" type="url" value={recordingUrl} onChange={(e) => setRecordingUrl(e.target.value)} maxLength={500} placeholder="https://" />
        <p className="muted-line">{side === 'company' ? 'The screen you came from, your browser and the BookOne version are sent with it.' : 'Your browser and the BookOne version are sent with it.'}</p>
        <div className="support-actions">
          <Button variant="ghost" type="button" onClick={() => router.push(base)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !subject.trim() || !description.trim() || (side === 'partner' && !tenantId)}>
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}
