'use client';

import { acknowledgeEmergencyAction } from '@/app/actions/support';
import { dayTime, useSupportWrite } from '@/components/support/use-write';
import { Button } from '@/components/ui/bookone-ui';

export type EmergencyNotice = { id: string; at: string; endsAt: string; reason: string };

/** Owners and admins see this on every screen until they say they saw it (docs/PARTNER_PROGRAMME_DESIGN.md 8.6). */
export function EmergencyBanner({ notices }: { notices: EmergencyNotice[] }) {
  const { write, busy } = useSupportWrite();
  return notices.map((n) => {
    const live = new Date(n.endsAt).getTime() > Date.now();
    return (
      <div key={n.id} className="access-banner is-emergency" role="status">
        <strong>BookOne opened your books in an emergency on {dayTime(n.at)}.</strong>{' '}
        <span>
          Why: {n.reason} It can only look, {live ? `until ${dayTime(n.endsAt)}` : `and it ended ${dayTime(n.endsAt)}`}. <a href="/company/access#log">See what was opened</a>
          {live ? (
            <>
              {' '}
              or <a href="/company/access">end it</a>
            </>
          ) : null}
          .
        </span>
        <Button variant="secondary" type="button" disabled={busy} onClick={() => void write(acknowledgeEmergencyAction, { requestId: n.id })}>
          I have seen this
        </Button>
      </div>
    );
  });
}
