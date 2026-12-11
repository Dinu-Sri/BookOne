import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getLoyaltyOverview } from '@/app/actions/loyalty';
import { getTenantInfo, listAccountsWithBalances } from '@/app/actions/workspace';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2, todayString } from '@/components/module/list-page';
import { ExpirePointsForm, LoyaltyCustomers, LoyaltySettingsForm } from '@/components/sales/loyalty-forms';
import { Badge } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Loyalty points' };

/** Sales → Loyalty points (docs/LOYALTY_POINTS_DESIGN.md section 6): the liability, customers, expiry, settings and what it posts. */
export default async function LoyaltyPage() {
  let tenant;
  let data;
  try {
    [tenant, data] = await Promise.all([getTenantInfo(), getLoyaltyOverview()]);
  } catch {
    redirect('/login?from=/sales/loyalty');
  }
  await assertScreenAccess('/sales/loyalty', 'read');
  const canWrite = jobCanWrite(tenant, 'Discounts');
  const accounts = canWrite ? await chartAccounts() : [];
  const { settings, liability, customers } = data;
  const months = [...liability.months].reverse();
  const last = liability.months.at(-1);
  const owed = last?.closing ?? 0;
  const books = last?.books ?? 0;
  const differs = Math.abs(owed - books) >= 0.005;
  const holders = customers.filter((c) => c.points > 0).length;
  const today = todayString();

  const liabilityPanel = (
    <section className="ux-card" aria-label="Liability">
      <div className="ux-card-head">
        <h2>Points owed to customers by month</h2>
        <span>
          Register against {liability.account.code} {liability.account.name}
        </span>
      </div>
      {months.length === 0 ? (
        <p className="ux-empty">{settings.enabled ? 'No points yet. Points are earned on POS sales with a named customer.' : 'Loyalty points are off. Turn them on in Settings.'}</p>
      ) : (
        <PagedTable
          className="table loyalty-table loyalty-months"
          head={
            <tr>
              <th>Month</th>
              <th className="num loyalty-opt">Opening</th>
              <th className="num">Earned</th>
              <th className="num">Spent</th>
              <th className="num loyalty-opt">Returns</th>
              <th className="num loyalty-opt">Expired</th>
              <th className="num loyalty-opt">Adjusted</th>
              <th className="num">Closing</th>
              <th className="num">In the books</th>
            </tr>
          }
          rows={months.map((m) => (
            <tr key={m.month}>
              <td className="loyalty-nowrap">{m.month}</td>
              <td className="num loyalty-opt" data-label="Opening">{formatLKR2(m.opening)}</td>
              <td className="num" data-label="Earned">{formatLKR2(m.earned)}</td>
              <td className="num" data-label="Spent">{formatLKR2(m.spent)}</td>
              <td className="num loyalty-opt" data-label="Returns">{formatLKR2(m.givenBack - m.takenBack)}</td>
              <td className="num loyalty-opt" data-label="Expired">{formatLKR2(m.expired)}</td>
              <td className="num loyalty-opt" data-label="Adjusted">{formatLKR2(m.adjusted)}</td>
              <td className="num" data-label="Closing">
                <strong>{formatLKR2(m.closing)}</strong>
              </td>
              <td className="num" data-label="In the books">
                {Math.abs(m.closing - m.books) >= 0.005 ? <Badge tone="danger">{formatLKR2(m.books)}</Badge> : formatLKR2(m.books)}
              </td>
            </tr>
          ))}
        />
      )}
    </section>
  );

  const posts = (
    <section className="ux-card" aria-label="What it posts">
      <div className="ux-card-head">
        <h2>What it posts</h2>
        <span>{settings.allocation === 'face_value' ? 'Face value' : 'Relative stand-alone price'} · VAT {settings.vatOnPoints === 'full_price' ? 'on the full price' : 'on the money part only'}</span>
      </div>
      <dl className="ux-statement loyalty-basis">
        <div>
          <dt>Points earned on a sale </dt>
          <dd>
            Dr {settings.deferralAccountCode} Loyalty points deferred · Cr {settings.liabilityAccountCode} Loyalty points liability, at the value set aside for the points
          </dd>
        </div>
        <div>
          <dt>Points paying part of a bill </dt>
          <dd>Dr {settings.liabilityAccountCode} (what the points carry) and Dr {settings.deferralAccountCode} (any rest) in place of cash; the sale posts as usual</dd>
        </div>
        <div>
          <dt>A return </dt>
          <dd>Points spent on the bill come back; points earned on it are taken back, oldest first</dd>
        </div>
        <div>
          <dt>Points expiring </dt>
          <dd>Dr {settings.liabilityAccountCode} · Cr {settings.deferralAccountCode}: the money becomes revenue</dd>
        </div>
        <div>
          <dt>Cash drawer </dt>
          <dd>Points are not cash: the Z report shows them on their own line, outside expected cash</dd>
        </div>
      </dl>
    </section>
  );

  return (
    <BookOneShell active="Loyalty points" tenant={tenant}>
      <div className="workspace ux-page screen-page">
        <h1 className="sr-only">Loyalty points</h1>
        <ScreenTabs
          label="Loyalty points"
          actions={
            <Link href="/pos" className="button secondary">
              Open POS
            </Link>
          }
          head={
            <div className="screen-head">
              <p className="loyalty-head-sum">
                <span>
                  {settings.enabled ? <Badge tone="success">On</Badge> : <Badge tone="neutral">Off</Badge>}{' '}
                  {settings.pointsPerUnit} {settings.pointsPerUnit === 1 ? 'point' : 'points'} per {formatLKR2(settings.earnUnit)} · one point pays {formatLKR2(settings.pointValue)}
                </span>
                <span>
                  Owed to customers <strong>{formatLKR2(owed)}</strong>
                </span>
                <span>
                  {holders} {holders === 1 ? 'customer' : 'customers'} with points
                </span>
                {differs ? (
                  <span>
                    <Badge tone="danger">The books show {formatLKR2(books)}</Badge>
                  </span>
                ) : null}
              </p>
            </div>
          }
          tabs={[
            { id: 'liability', label: 'Liability' },
            { id: 'customers', label: 'Customers', count: holders || undefined },
            { id: 'expire', label: 'Expire points' },
            { id: 'settings', label: 'Settings' },
            { id: 'posts', label: 'What it posts' },
          ]}
          panels={{
            liability: liabilityPanel,
            customers: <LoyaltyCustomers rows={customers} pointValue={settings.pointValue} />,
            expire: <ExpirePointsForm today={today} canWrite={canWrite} expiryOn={settings.expiryMonths !== null} />,
            settings: <LoyaltySettingsForm settings={settings} accounts={accounts} canWrite={canWrite} accountsFixed={data.accountsFixed} />,
            posts,
          }}
        />
      </div>
    </BookOneShell>
  );
}

/** Postable liability and revenue accounts for the two account pickers. */
async function chartAccounts() {
  try {
    return (await listAccountsWithBalances())
      .filter((a) => (a.type === 'liability' || a.type === 'revenue') && a.isGroup !== '1' && a.isActive !== '0')
      .map((a) => ({ code: a.code, name: a.name, type: a.type }));
  } catch {
    return [];
  }
}
