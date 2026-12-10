import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getDocumentFormOptions } from '@/app/actions/documents';
import { getStocktake, getStocktakeFormData, type StocktakeLineView } from '@/app/actions/stocktakes';
import { getTenantInfo } from '@/app/actions/workspace';
import {
  AddFoundItemForm,
  CancelStocktakeForm,
  CountSheet,
  FinishCountingButton,
  PostedDocuments,
  PostStocktakePanel,
  ReviewTable,
  StocktakeRecord,
  UndoStocktakeForm,
} from '@/components/inventory/stocktake-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { formatLKR2 } from '@/components/module/list-page';
import { Badge } from '@/components/ui/bookone-ui';
import { FormBackLink } from '@/components/ui/form-shell';
import { assertScreenAccess, getMyAccess } from '@/lib/access';
import { STOCKTAKE_STATE_LABELS, STOCKTAKE_STATE_TONE as STATE_TONE, STOCKTAKE_TYPE_LABELS, type BlindLine } from '@/lib/stocktake';

export const metadata = { title: 'Stocktake' };

const EVENT_WORDS: Record<string, string> = {
  started: 'Counting started',
  found_item: 'Found item added',
  counting_finished: 'Counting finished',
  recount_requested: 'Recount started',
  line_excluded: 'Line left out',
  closed: 'Closed',
  handed_over: 'Handed over for posting',
  approved_own_count: 'Owner approved their own count',
  posted: 'Posted',
  cancelled: 'Cancelled',
  reversed: 'Undone',
};

export default async function StocktakePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let tenant;
  let st;
  let form;
  try {
    [tenant, st, form] = await Promise.all([getTenantInfo(), getStocktake(id), getStocktakeFormData()]);
  } catch {
    redirect(`/login?from=/inventory/stocktakes/${id}`);
  }
  await assertScreenAccess('/inventory/stocktakes', 'read');
  if (!st) notFound();
  const access = await getMyAccess();
  const canCount = st.canManage || Boolean(access?.allows('inventory.stocktakes.count', 'write'));
  const counting = st.state === 'counting';
  const manageLines = st.canManage ? (st.lines as StocktakeLineView[]) : null;
  const blindLines: BlindLine[] = manageLines ? manageLines.map((l) => l.blind) : (st.lines as BlindLine[]);
  const expectedById = manageLines ? Object.fromEntries(manageLines.map((l) => [l.id, l.outcome.expected])) : undefined;
  const sentence =
    st.state === 'counting'
      ? `Counting ${st.locationName}. Stock there does not move until counting finishes.`
      : st.state === 'in_review'
        ? 'Counting finished. Compare counted with expected, recount what looks wrong, then close or hand over.'
        : st.state === 'awaiting_posting'
          ? 'The differences were reviewed and wait for posting by an Owner or Admin. Stock and the books have not changed yet.'
          : st.state === 'posted'
            ? 'Posted: stock and the books now match the count. A posted stocktake cannot be edited.'
            : st.state === 'reversed'
              ? `Undone: stock, its cost and the journal went back to how they were before posting. ${st.posting?.reversalReason ? `Why: ${st.posting.reversalReason}` : ''}`.trim()
              : st.state === 'closed'
              ? 'Closed: the count matched the books. Nothing was posted.'
              : `Cancelled: ${st.cancelReason ?? ''}`;
  const accountOptions = st.posting?.canApprove && st.state === 'awaiting_posting' ? await getDocumentFormOptions() : null;

  return (
    <BookOneShell active="Stocktakes" tenant={tenant}>
      <div className="workspace ux-page">
        <FormBackLink href="/inventory/stocktakes" parent="Stocktakes" />
        <header className="ux-head">
          <div className="ux-head-text">
            <div>
              <h1 className="page-title">
                {st.reference} <Badge tone={STATE_TONE[st.state] ?? 'neutral'}>{STOCKTAKE_STATE_LABELS[st.state] ?? st.state}</Badge>
              </h1>
              <p>{sentence}</p>
            </div>
          </div>
          {counting && st.canManage && st.summary ? (
            <div className="ux-head-actions">
              <FinishCountingButton sessionId={st.id} version={st.version} toCount={st.summary.toCount} />
            </div>
          ) : null}
        </header>
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card" aria-label={counting ? 'Count sheet' : 'Review'}>
              <div className="ux-card-head">
                <h2>{counting ? 'Count sheet' : 'Counted against expected'}</h2>
                <span>
                  {st.locationName} · {st.categoryName ? `Category: ${st.categoryName}` : (STOCKTAKE_TYPE_LABELS[st.countType] ?? st.countType)}
                </span>
              </div>
              {counting ? (
                canCount ? (
                  <CountSheet sessionId={st.id} lines={blindLines} expectedById={expectedById} />
                ) : (
                  <p className="ux-empty">You can see this stocktake but not enter counts.</p>
                )
              ) : manageLines && st.summary ? (
                <ReviewTable sessionId={st.id} version={st.version} lines={manageLines} summary={st.summary} editable={st.state === 'in_review'} leaveOut={st.state === 'in_review' || st.state === 'awaiting_posting'} />
              ) : (
                <p className="ux-empty">Counting has finished. The review is for people who manage stocktakes.</p>
              )}
              {counting && canCount ? (
                <div className="stk-card-extra">
                  <AddFoundItemForm sessionId={st.id} products={form.products} />
                </div>
              ) : null}
            </section>
            {st.posting && st.state === 'awaiting_posting' ? (
              <PostStocktakePanel
                sessionId={st.id}
                version={st.version}
                placeName={st.locationName}
                posting={st.posting}
                expenseAccounts={accountOptions?.expenseAccounts ?? []}
                incomeAccounts={accountOptions?.revenueAccounts ?? []}
              />
            ) : null}
            {st.posting && (st.state === 'posted' || st.state === 'reversed') ? <PostedDocuments posting={st.posting} /> : null}
            {st.posting?.canApprove && st.state === 'posted' ? <UndoStocktakeForm sessionId={st.id} version={st.version} reference={st.reference} /> : null}
            {st.canManage && st.events.length ? (
              <StocktakeRecord
                attempts={st.attemptLog}
                events={
                  <ul className="stk-events">
                    {st.events.map((e, i) => (
                      <li key={i}>
                        <span className="stk-nowrap">{e.at.slice(0, 16)}</span>
                        <span>
                          {EVENT_WORDS[e.action] ?? e.action}
                          {e.actor ? ` · ${e.actor}` : ''}
                          {typeof e.detail.reason === 'string' ? ` · ${e.detail.reason}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                }
              />
            ) : null}
            {st.canManage && ['counting', 'in_review', 'awaiting_posting'].includes(st.state) ? (
              <CancelStocktakeForm sessionId={st.id} version={st.version} />
            ) : null}
          </div>
          <aside className="ux-guide" aria-label="Stocktake at a glance">
            <h2>At a glance</h2>
            <dl className="ux-statement stk-glance">
              <div>
                <dt>Location </dt>
                <dd>{st.locationName}</dd>
              </div>
              <div>
                <dt>Count date </dt>
                <dd>{st.accountingDate}</dd>
              </div>
              {st.summary ? (
                <>
                  <div>
                    <dt>Lines </dt>
                    <dd>{st.summary.lines}</dd>
                  </div>
                  <div>
                    <dt>Not counted yet </dt>
                    <dd>{st.summary.toCount}</dd>
                  </div>
                  <div>
                    <dt>Match </dt>
                    <dd>{st.summary.matched}</dd>
                  </div>
                  <div>
                    <dt>Differ </dt>
                    <dd>{st.summary.differences}</dd>
                  </div>
                  {st.summary.zeroCounts ? (
                    <div>
                      <dt>Counted zero </dt>
                      <dd>{st.summary.zeroCounts}</dd>
                    </div>
                  ) : null}
                  <div className="is-total">
                    <dt>Estimated difference </dt>
                    <dd>{formatLKR2(Number(st.summary.differenceValue))}</dd>
                  </div>
                </>
              ) : null}
            </dl>
            {st.canManage ? (
              <p>
                {st.state === 'posted' || st.state === 'reversed' ? (
                  <>
                    <strong>Posted:</strong> the amounts in the journal use the actual lot cost at posting.
                  </>
                ) : (
                  <>
                    <strong>Estimate only:</strong> values use the {st.costingMethod === 'fifo' ? 'FIFO lots' : 'product cost'} at the cut-off.
                    Posting uses the actual cost.
                  </>
                )}
              </p>
            ) : (
              <p>
                <strong>Blind count:</strong> count what you see. A second save of the same line replaces the first.
              </p>
            )}
            {st.note ? (
              <p>
                <strong>Note:</strong> {st.note}
              </p>
            ) : null}
            <Link href="/docs/inventory/stocktake" className="pdh-quiet">
              How stocktakes work
            </Link>
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
