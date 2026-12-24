'use client';

import { answerPersonAction } from '@/app/actions/reseller-work';
import { useSupportWrite } from '@/components/support/use-write';
import { askConfirm } from '@/components/ui/ask';
import { Button } from '@/components/ui/bookone-ui';
import type { AskedPerson } from '@/lib/reseller-work';

/** Company → Team: people the company's reseller asked to add; nobody joins before an owner or admin approves (guard G27). */
export function AskedPeople({ people }: { people: AskedPerson[] }) {
  const { write, busy } = useSupportWrite();
  if (people.length === 0) return null;
  async function approve(p: AskedPerson) {
    const ok = await askConfirm({ title: `Approve ${p.email}?`, message: `This person can sign in to your company and do the job ${p.job}. Approve only someone you know.`, confirmLabel: 'Approve' });
    if (ok) await write(answerPersonAction, { inviteId: p.id, answer: 'approve' });
  }
  return (
    <section className="ux-card" aria-labelledby="ppl-asked-title">
      <header className="ux-card-head">
        <h2 id="ppl-asked-title">Your reseller asks to add</h2>
        <span>{people.length}</span>
      </header>
      <ul className="ppl-list">
        {people.map((p) => (
          <li key={p.id} className="ppl-row">
            <span className="ppl-avatar is-pending" aria-hidden>
              @
            </span>
            <div className="ppl-who">
              <strong>{p.email}</strong>
              <span>
                Job: {p.job} · asked by {p.reseller}
              </span>
            </div>
            <div className="ppl-actions">
              <Button variant="ghost" type="button" disabled={busy} onClick={() => void write(answerPersonAction, { inviteId: p.id, answer: 'decline' })}>
                Decline
              </Button>
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void approve(p)}>
                Approve
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
