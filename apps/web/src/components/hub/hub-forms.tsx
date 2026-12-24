'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import {
  acceptTermsAction,
  addPartnerMemberAction,
  addPayoutAccountAction,
  applyPartnerAction,
  markNotificationsReadAction,
  removePartnerMemberAction,
  resubmitApplicationAction,
  savePartnerContactAction,
  uploadPartnerDocumentAction,
} from '@/app/actions/partner-hub';
import { LegalLink } from '@/components/layout/legal-links';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextAreaField, TextField } from '@/components/ui/text-field';
import { DOCUMENT_KIND_LABEL, HUB_ROLE_LABEL, REVIEW_STATUS } from '@bookone/partners';

type Result = { ok: true; id?: string } | { ok: false; error: string };

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }) : '';

function useWrite() {
  const router = useRouter();
  return async function write(fn: () => Promise<Result>, done: string, after?: (r: Result) => void) {
    await withFormPending(async () => {
      const r = await fn();
      if (!r.ok) {
        pushStatusToast({ kind: 'error', message: r.error });
        return;
      }
      pushStatusToast({ kind: 'success', message: done });
      after?.(r);
      router.refresh();
    });
  };
}

type Terms = { id: string; title: string; version: number; body: string };

// ---------- Apply ----------

export function ApplyForm({ agreement, referral, defaultEmail }: { agreement: Terms; referral: Terms; defaultEmail: string }) {
  const router = useRouter();
  const [kind, setKind] = useState('individual');
  const [v, setV] = useState({ legalName: '', tradingName: '', idNumber: '', tin: '', vatNumber: '', email: defaultEmail, phone: '', address: '', district: '' });
  const [agree, setAgree] = useState(false);
  const [agreeReferral, setAgreeReferral] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((o) => ({ ...o, [k]: e.target.value }));

  async function submit() {
    const fd = new FormData();
    fd.set('kind', kind);
    for (const [k, val] of Object.entries(v)) fd.set(k, val);
    fd.set('acceptAgreement', agree ? agreement.id : '');
    fd.set('acceptReferral', agreeReferral ? referral.id : '');
    await withFormPending(async () => {
      const r = await applyPartnerAction(fd);
      if (!r.ok) return pushStatusToast({ kind: 'error', message: r.error });
      pushStatusToast({ kind: 'success', message: 'Application sent. Next, add your documents and bank details.' });
      router.push('/hub');
      router.refresh();
    });
  }

  const business = kind === 'business';
  return (
    <div className="stack hub-apply" style={{ gap: 16 }}>
      <section className="ux-card" aria-label="About you">
        <div className="ux-card-head">
          <h2>About you</h2>
        </div>
        <div className="ux-card-body hub-grid">
          <SelectField
            id="apply-kind"
            label="You are applying as"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'individual', label: 'An individual' },
              { value: 'business', label: 'A business' },
            ]}
          />
          <TextField id="apply-name" label={business ? 'Registered business name' : 'Full name as on your NIC'} value={v.legalName} onChange={set('legalName')} required maxLength={200} />
          <TextField id="apply-trading" label="Trading name" value={v.tradingName} onChange={set('tradingName')} maxLength={200} help="Optional: the name customers know." />
          <TextField
            id="apply-id"
            label={business ? 'Business registration number' : 'NIC or passport number'}
            value={v.idNumber}
            onChange={set('idNumber')}
            required
            maxLength={30}
            help="Stored encrypted. Used to check identity and stop self-referral."
          />
          <TextField id="apply-tin" label="TIN" value={v.tin} onChange={set('tin')} maxLength={30} help="Optional." />
          <TextField id="apply-vat" label="VAT number" value={v.vatNumber} onChange={set('vatNumber')} maxLength={30} help="Only if VAT registered." />
          <TextField id="apply-email" label="Contact email" type="email" value={v.email} onChange={set('email')} required maxLength={320} />
          <TextField id="apply-phone" label="Phone" inputMode="tel" value={v.phone} onChange={set('phone')} required maxLength={30} />
          <TextField id="apply-district" label="District" value={v.district} onChange={set('district')} maxLength={60} />
          <TextAreaField id="apply-address" label="Address" value={v.address} onChange={set('address')} required rows={2} maxLength={500} className="hub-span" />
        </div>
      </section>
      <section className="ux-card" aria-label="Agreements">
        <div className="ux-card-head">
          <h2>Agreements</h2>
        </div>
        <div className="ux-card-body stack" style={{ gap: 12 }}>
          {[
            { t: agreement, on: agree, set: setAgree, id: 'apply-agree' },
            { t: referral, on: agreeReferral, set: setAgreeReferral, id: 'apply-agree-referral' },
          ].map(({ t, on, set: setOn, id }) => (
            <div key={t.id} className="hub-terms">
              <h3>
                {t.title} <span className="muted-line">version {t.version}</span>
              </h3>
              <div className="hub-terms-text" tabIndex={0}>
                {t.body}
              </div>
              <label className="asset-check">
                <input id={id} type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
                <span>I have read and accept the {t.title}</span>
              </label>
            </div>
          ))}
          <p className="muted-line">
            How we use your details is in the <LegalLink page="privacy" />.
          </p>
        </div>
      </section>
      <div>
        <Button variant="primary" type="button" onClick={submit} disabled={!agree || !agreeReferral}>
          Send application
        </Button>
      </div>
    </div>
  );
}

export function ResubmitButton({ partnerId }: { partnerId: string }) {
  const write = useWrite();
  return (
    <Button variant="primary" type="button" onClick={() => write(() => resubmitApplicationAction(partnerId), 'Sent for review.')}>
      Send for review
    </Button>
  );
}

export function NotificationsList({ items }: { items: { id: string; title: string; body: string | null; createdAt: string; read: boolean }[] }) {
  const write = useWrite();
  const unread = items.filter((i) => !i.read).length;
  return (
    <section className="ux-card" id="notifications" aria-label="Notifications">
      <div className="ux-card-head">
        <h2>Notifications</h2>
        {unread ? (
          <Button variant="secondary" type="button" onClick={() => write(() => markNotificationsReadAction(), 'Marked as read.')}>
            Mark all read
          </Button>
        ) : null}
      </div>
      <div className="ux-card-body">
        {items.length === 0 ? (
          <p className="muted-line">Nothing yet. Decisions about your application and payouts show here and come by email.</p>
        ) : (
          <ul className="hub-notes">
            {items.map((n) => (
              <li key={n.id} className={n.read ? undefined : 'is-new'}>
                <strong>{n.title}</strong>
                <span className="muted-line">{date(n.createdAt)}</span>
                {n.body ? <p>{n.body}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ---------- Profile ----------

type Contact = { tradingName: string | null; email: string; phone: string; address: string; district: string | null; tin: string | null; vatNumber: string | null };

export function ContactForm({ partnerId, contact, canEdit }: { partnerId: string; contact: Contact; canEdit: boolean }) {
  const write = useWrite();
  const [v, setV] = useState({
    tradingName: contact.tradingName ?? '',
    email: contact.email,
    phone: contact.phone,
    address: contact.address,
    district: contact.district ?? '',
    tin: contact.tin ?? '',
    vatNumber: contact.vatNumber ?? '',
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((o) => ({ ...o, [k]: e.target.value }));
  function save() {
    const fd = new FormData();
    fd.set('partnerId', partnerId);
    for (const [k, val] of Object.entries(v)) fd.set(k, val);
    void write(() => savePartnerContactAction(fd), 'Details saved.');
  }
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="hub-grid">
        <TextField id="c-trading" label="Trading name" value={v.tradingName} onChange={set('tradingName')} disabled={!canEdit} maxLength={200} />
        <TextField id="c-email" label="Contact email" value={v.email} onChange={set('email')} disabled={!canEdit} maxLength={320} />
        <TextField id="c-phone" label="Phone" value={v.phone} onChange={set('phone')} disabled={!canEdit} maxLength={30} />
        <TextField id="c-district" label="District" value={v.district} onChange={set('district')} disabled={!canEdit} maxLength={60} />
        <TextField id="c-tin" label="TIN" value={v.tin} onChange={set('tin')} disabled={!canEdit} maxLength={30} />
        <TextField id="c-vat" label="VAT number" value={v.vatNumber} onChange={set('vatNumber')} disabled={!canEdit} maxLength={30} />
        <TextAreaField id="c-address" label="Address" value={v.address} onChange={set('address')} disabled={!canEdit} rows={2} maxLength={500} className="hub-span" />
      </div>
      {canEdit ? (
        <div className="hub-form-actions">
          <Button variant="primary" type="button" onClick={save}>
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}

type Doc = { id: string; kind: string; fileName: string; expiresOn: string | null; status: string; reviewNote: string | null; createdAt: string };

function FilePick({ id, onPick, file }: { id: string; onPick: (f: File | null) => void; file: File | null }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="field">
      <label htmlFor={id}>File</label>
      <div className="hub-file">
        <Button type="button" variant="secondary" onClick={() => input.current?.click()}>
          Choose file
        </Button>
        <span className="muted-line">{file ? file.name : 'PDF, JPG, PNG or WebP, up to 12 MB'}</span>
      </div>
      <input id={id} ref={input} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
    </div>
  );
}

export function DocumentsPanel({ partnerId, documents, canEdit, individual }: { partnerId: string; documents: Doc[]; canEdit: boolean; individual: boolean }) {
  const write = useWrite();
  const [kind, setKind] = useState(individual ? 'nic' : 'business_registration');
  const [expires, setExpires] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const kinds = individual ? ['nic', 'passport', 'bank_proof', 'other'] : ['business_registration', 'bank_proof', 'other'];
  function upload() {
    if (!file) return pushStatusToast({ kind: 'error', message: 'Choose a file.' });
    const fd = new FormData();
    fd.set('partnerId', partnerId);
    fd.set('kind', kind);
    fd.set('expiresOn', expires);
    fd.set('file', file);
    void write(() => uploadPartnerDocumentAction(fd), 'Document added. BookOne reviews it.', () => {
      setFile(null);
      setExpires('');
    });
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      {canEdit ? (
        <div className="hub-upload">
          <SelectField id="doc-kind" label="Document" value={kind} onChange={setKind} options={kinds.map((k) => ({ value: k, label: DOCUMENT_KIND_LABEL[k]! }))} />
          <DateField id="doc-expires" label="Expires on (optional)" value={expires} onChange={setExpires} allowBlank />
          <FilePick id="doc-file" file={file} onPick={setFile} />
          <Button type="button" variant="primary" onClick={upload} disabled={!file}>
            Upload
          </Button>
        </div>
      ) : null}
      <PagedTable
        head={
          <tr>
            <th>Document</th>
            <th>File</th>
            <th>Added</th>
            <th>Expires</th>
            <th>Status</th>
          </tr>
        }
        rows={
          documents.length === 0
            ? [
                <tr key="none">
                  <td colSpan={5} className="muted-line">
                    No documents yet. Add your {individual ? 'NIC or passport' : 'business registration certificate'} and a bank letter or statement.
                  </td>
                </tr>,
              ]
            : documents.map((d) => (
                <tr key={d.id}>
                  <td>{DOCUMENT_KIND_LABEL[d.kind] ?? d.kind}</td>
                  <td>
                    <a href={`/api/partners/documents/${d.id}`} target="_blank" rel="noreferrer">
                      {d.fileName}
                    </a>
                  </td>
                  <td>{date(d.createdAt)}</td>
                  <td>{date(d.expiresOn)}</td>
                  <td>
                    <Badge tone={REVIEW_STATUS[d.status]?.tone ?? 'neutral'}>{REVIEW_STATUS[d.status]?.label ?? d.status}</Badge>
                    {d.reviewNote ? <div className="muted-line">{d.reviewNote}</div> : null}
                  </td>
                </tr>
              ))
        }
      />
    </div>
  );
}

type Account = { id: string; bankName: string; branch: string; accountName: string; accountTail: string; status: string; reviewNote: string | null; usableFrom: string | null; createdAt: string };

export function BankPanel({ partnerId, accounts, proofs, canEdit, legalName }: { partnerId: string; accounts: Account[]; proofs: Doc[]; canEdit: boolean; legalName: string }) {
  const write = useWrite();
  const usable = proofs.filter((p) => p.status !== 'rejected');
  const [v, setV] = useState({ bankName: '', branch: '', accountName: legalName, accountNo: '', proofDocumentId: usable[0]?.id ?? '' });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((o) => ({ ...o, [k]: e.target.value }));
  async function add() {
    const ok = await askConfirm({
      title: 'Add this payout account?',
      message: 'BookOne checks it against your bank letter. Your owners and admins are told by email. A changed account waits a few days before payouts use it.',
      confirmLabel: 'Add account',
    });
    if (!ok) return;
    const fd = new FormData();
    fd.set('partnerId', partnerId);
    for (const [k, val] of Object.entries(v)) fd.set(k, val);
    void write(() => addPayoutAccountAction(fd), 'Payout account added. BookOne verifies it.', () => setV((o) => ({ ...o, accountNo: '' })));
  }
  return (
    <div className="stack" style={{ gap: 16 }}>
      {canEdit ? (
        usable.length === 0 ? (
          <p className="muted-line">First add a bank letter or statement header in Documents: it must show the account in your own name.</p>
        ) : (
          <div className="hub-grid">
            <TextField id="b-bank" label="Bank" value={v.bankName} onChange={set('bankName')} maxLength={120} />
            <TextField id="b-branch" label="Branch" value={v.branch} onChange={set('branch')} maxLength={120} />
            <TextField id="b-name" label="Name on the account" value={v.accountName} onChange={set('accountName')} maxLength={200} help="Must be your own name." />
            <TextField id="b-number" label="Account number" inputMode="numeric" value={v.accountNo} onChange={set('accountNo')} maxLength={24} />
            <SelectField
              id="b-proof"
              label="Bank letter or statement"
              value={v.proofDocumentId}
              onChange={(val) => setV((o) => ({ ...o, proofDocumentId: val }))}
              options={usable.map((p) => ({ value: p.id, label: `${p.fileName} (${date(p.createdAt)})` }))}
            />
            <div className="hub-actions-end">
              <Button type="button" variant="primary" onClick={add}>
                Add account
              </Button>
            </div>
          </div>
        )
      ) : (
        <p className="muted-line">Only an owner can add or change the payout account.</p>
      )}
      <PagedTable
        head={
          <tr>
            <th>Bank</th>
            <th>Account</th>
            <th>Name</th>
            <th>Status</th>
            <th>Payouts from</th>
          </tr>
        }
        rows={
          accounts.length === 0
            ? [
                <tr key="none">
                  <td colSpan={5} className="muted-line">
                    No payout account yet.
                  </td>
                </tr>,
              ]
            : accounts.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.bankName}
                    <div className="muted-line">{a.branch}</div>
                  </td>
                  <td>{a.accountTail}</td>
                  <td>{a.accountName}</td>
                  <td>
                    <Badge tone={REVIEW_STATUS[a.status]?.tone ?? 'neutral'}>{REVIEW_STATUS[a.status]?.label ?? a.status}</Badge>
                    {a.reviewNote ? <div className="muted-line">{a.reviewNote}</div> : null}
                  </td>
                  <td>{date(a.usableFrom)}</td>
                </tr>
              ))
        }
      />
    </div>
  );
}

type Acceptance = { termsId: string; title: string; version: number; acceptedAt: string; acceptedBy: string };

export function AgreementsPanel({ partnerId, acceptances, pending, canAccept }: { partnerId: string; acceptances: Acceptance[]; pending: Terms[]; canAccept: boolean }) {
  const write = useWrite();
  return (
    <div className="stack" style={{ gap: 16 }}>
      {pending.map((t) => (
        <div key={t.id} className="hub-terms">
          <h3>
            New: {t.title} <span className="muted-line">version {t.version}</span>
          </h3>
          <div className="hub-terms-text" tabIndex={0}>
            {t.body}
          </div>
          {canAccept ? (
            <div>
              <Button type="button" variant="primary" onClick={() => write(() => acceptTermsAction(partnerId, t.id), 'Accepted.')}>
                Accept version {t.version}
              </Button>
            </div>
          ) : (
            <p className="muted-line">An owner or admin accepts new terms.</p>
          )}
        </div>
      ))}
      <PagedTable
        head={
          <tr>
            <th>Agreement</th>
            <th>Version</th>
            <th>Accepted</th>
            <th>By</th>
          </tr>
        }
        rows={acceptances.map((a) => (
          <tr key={a.termsId}>
            <td>{a.title}</td>
            <td>{a.version}</td>
            <td>{date(a.acceptedAt)}</td>
            <td>{a.acceptedBy}</td>
          </tr>
        ))}
      />
    </div>
  );
}

// ---------- Team ----------

type Member = { id: string; userId: string; email: string; name: string | null; hubRole: string; twoFactor: boolean; createdAt: string };

export function TeamPanel({ partnerId, members, myRole, me }: { partnerId: string; members: Member[]; myRole: string; me: string }) {
  const write = useWrite();
  const canEdit = myRole === 'owner' || myRole === 'admin';
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('agent');
  function add() {
    const fd = new FormData();
    fd.set('partnerId', partnerId);
    fd.set('email', email);
    fd.set('hubRole', role);
    void write(() => addPartnerMemberAction(fd), 'Member added. They are told by email.', () => setEmail(''));
  }
  async function remove(m: Member) {
    const ok = await askConfirm({
      title: `Remove ${m.email}?`,
      message: 'They lose access to this partner at once. The removal is kept in the history.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (ok) void write(() => removePartnerMemberAction(partnerId, m.id), 'Member removed.');
  }
  const roles = (myRole === 'owner' ? ['owner', 'admin', 'agent', 'finance'] : ['admin', 'agent', 'finance']).map((r) => ({ value: r, label: HUB_ROLE_LABEL[r]! }));
  return (
    <div className="stack" style={{ gap: 16 }}>
      {canEdit ? (
        <div className="hub-upload">
          <TextField id="t-email" label="Their BookOne sign-in email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} />
          <SelectField id="t-role" label="Role" value={role} onChange={setRole} options={roles} />
          <Button type="button" variant="primary" onClick={add} disabled={!email.trim()}>
            Add member
          </Button>
        </div>
      ) : null}
      <PagedTable
        head={
          <tr>
            <th>Person</th>
            <th>Role</th>
            <th>Two-factor</th>
            <th>Added</th>
            <th aria-label="Actions" />
          </tr>
        }
        rows={members.map((m) => (
          <tr key={m.id}>
            <td>
              {m.name || m.email}
              {m.name ? <div className="muted-line">{m.email}</div> : null}
            </td>
            <td>{HUB_ROLE_LABEL[m.hubRole] ?? m.hubRole}</td>
            <td>
              <Badge tone={m.twoFactor ? 'success' : 'warning'}>{m.twoFactor ? 'On' : 'Not set up'}</Badge>
            </td>
            <td>{date(m.createdAt)}</td>
            <td className="td-actions">
              {canEdit && m.userId !== me && (m.hubRole !== 'owner' || myRole === 'owner') ? (
                <Button type="button" variant="secondary" onClick={() => remove(m)}>
                  Remove
                </Button>
              ) : null}
            </td>
          </tr>
        ))}
      />
      <p className="muted-line">
        Owners manage everything, including bank details. Admins manage everything but bank details. Agents handle clients and tickets. Finance sees earnings and payouts.
      </p>
    </div>
  );
}
