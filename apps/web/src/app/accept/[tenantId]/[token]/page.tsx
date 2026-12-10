import { getAcceptance } from '@/app/actions/asset-tracking';
import { AcceptForm } from '@/components/assets/accept-form';

export const metadata = { title: 'Sign for items · BookOne', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * The custodian accepts assigned assets on their phone with a signature (owner decision 2026-12-10). No sign-in: the random
 * 40-character token in the link is the key, and the page shows only the items of this request.
 */
export default async function AcceptPage({ params }: { params: Promise<{ tenantId: string; token: string }> }) {
  const { tenantId, token } = await params;
  const view = await getAcceptance(tenantId, token).catch(() => null);

  return (
    <main className="accept-page">
      <div className="accept-card">
        {!view ? (
          <>
            <h1>This link is not valid</h1>
            <p>Ask the person who gave you the items for a new link.</p>
          </>
        ) : (
          <>
            <p className="accept-kicker">{view.company}</p>
            <h1>{view.state === 'accepted' ? 'Signed' : `Items for ${view.custodian}`}</h1>
            <ul className="accept-items">
              {view.items.map((i) => (
                <li key={i.tag}>
                  <strong>{i.name}</strong>
                  <span>
                    {i.tag}
                    {i.serialNumber ? ` · serial ${i.serialNumber}` : ''} · from {i.assignedOn}
                  </span>
                </li>
              ))}
            </ul>
            {view.state === 'accepted' ? (
              <p className="accept-done">
                Signed by {view.signerName} on {view.acceptedAt?.slice(0, 10)}.
              </p>
            ) : view.state === 'expired' ? (
              <p className="accept-done">This link has run out. Ask the person who gave you the items to show it again.</p>
            ) : (
              <>
                <p>By signing you confirm you have received these items and will look after them.</p>
                <AcceptForm tenantId={tenantId} token={token} custodian={view.custodian} />
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
