'use client';

import { CATEGORY_LABEL, STANDARD_AREAS, STATEMENT_CATEGORIES, standardNote, type StatementCategory } from '@bookone/accounting';
import { useState } from 'react';
import { confirmSureCategoriesAction, saveCategoryAction, saveStatementSettingsAction, type StatementAdmin } from '@/app/actions/statement-settings';
import { useSupportWrite } from '@/components/support/use-write';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';

const STANDARDS = [
  { value: 'slfrs_sme', label: 'SLFRS for SMEs', text: 'For small and medium companies. The layout of your reports stays as it is.' },
  { value: 'slfrs', label: 'Full SLFRS', text: 'Reports follow SLFRS 18 for years that begin on or after 1 January 2027, and LKAS 1 before that.' },
  { value: 'slfrs_smaller', label: 'SLFRS for Smaller Entities', text: 'For the smallest companies. The layout of your reports stays as it is.' },
];
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function StandardCard({ data, canWrite }: { data: StatementAdmin; canWrite: boolean }) {
  const { write, busy } = useSupportWrite();
  const [standard, setStandard] = useState<string>(data.standard);
  const [business, setBusiness] = useState(data.financeBusiness ? '1' : '0');
  const [early, setEarly] = useState(data.earlyFrom ?? '');
  const full = standard === 'slfrs';
  return (
    <form
      className="ux-card"
      aria-label="Accounting standard"
      onSubmit={(e) => {
        e.preventDefault();
        void write(saveStatementSettingsAction, { standard, financeBusiness: business, earlyFrom: early });
      }}
    >
      <header className="ux-card-head">
        <h2>Accounting standard</h2>
      </header>
      <div className="ux-card-body ast-form">
        <SelectField id="ast-standard" label="Your statements follow" value={standard} onChange={setStandard} disabled={!canWrite} options={STANDARDS.map(({ value, label }) => ({ value, label }))} help={STANDARDS.find((x) => x.value === standard)?.text} />
        {full ? (
          <SelectField
            id="ast-business"
            label="Main business"
            value={business}
            onChange={setBusiness}
            disabled={!canWrite}
            options={[{ value: '0', label: 'Goods or services' }, { value: '1', label: 'Lending or investing' }]}
            help={business === '1' ? 'SLFRS 18 has other rules for lenders and investors. BookOne keeps the LKAS 1 layout for them; ask your accountant.' : undefined}
          />
        ) : null}
        {full && business === '0' && data.earlyYears.length ? (
          <SelectField
            id="ast-early"
            label="Begin SLFRS 18"
            value={early}
            onChange={setEarly}
            disabled={!canWrite}
            options={[{ value: '', label: 'When it must (2027)' }, ...data.earlyYears.map((d) => ({ value: d, label: `Early, from ${day(d)}` }))]}
            help="Most companies wait. Beginning early is allowed."
          />
        ) : null}
      </div>
      {canWrite ? (
        <footer className="ux-card-body dep-actions">
          <Button variant="primary" type="submit" disabled={busy}>
            Save
          </Button>
        </footer>
      ) : null}
    </form>
  );
}

function CategoriesCard({ data, canWrite }: { data: StatementAdmin; canWrite: boolean }) {
  const { write, busy } = useSupportWrite();
  const open = data.accounts.filter((a) => !a.saved);
  const [all, setAll] = useState(open.length === 0);
  const [draft, setDraft] = useState<Record<string, StatementCategory>>({});
  const sure = open.filter((a) => a.sure).length;
  // What a person has to look at comes first.
  const shown = [...(all ? data.accounts : open)].sort((a, b) => Number(!!a.saved) - Number(!!b.saved) || Number(a.sure) - Number(b.sure) || a.code.localeCompare(b.code, 'en', { numeric: true }));
  return (
    <section className="ux-card" aria-labelledby="ast-cat-title">
      <header className="ux-card-head">
        <h2 id="ast-cat-title">Account categories</h2>
        <div className="dep-actions">
          {open.length && open.length < data.accounts.length ? <Button type="button" onClick={() => setAll(!all)}>{all ? `Show to confirm (${open.length})` : 'Show all'}</Button> : null}
          {canWrite && sure ? (
            <Button variant="primary" type="button" disabled={busy} onClick={() => void write(confirmSureCategoriesAction, {})}>
              Confirm the {sure} clear ones
            </Button>
          ) : null}
        </div>
      </header>
      <div className="ux-card-body">
        <p className="field-help">
          {open.length ? 'SLFRS 18 shows each account by its category. BookOne proposes one; you decide.' : 'Every account has a confirmed category.'} Your profit stays the same.
        </p>
      </div>
      <PagedTable
        className="table"
        key={all ? 'all' : 'open'}
        head={
          <tr>
            <th>Account</th>
            <th>Category</th>
            <th />
          </tr>
        }
        rows={shown.map((a) => {
          const value = draft[a.id] ?? a.saved ?? a.proposed;
          const changed = value !== a.saved;
          return (
            <tr key={a.id}>
              <td>
                {a.code} · {a.name}
              </td>
              <td>
                <SelectField
                  id={`ast-cat-${a.code}`}
                  label={`Category of ${a.name}`}
                  className="dep-usual"
                  value={value}
                  disabled={!canWrite}
                  onChange={(v) => setDraft({ ...draft, [a.id]: v as StatementCategory })}
                  options={STATEMENT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))}
                />
              </td>
              <td>
                <div className="dep-actions">
                  {a.saved && !changed ? <Badge tone="success">Confirmed</Badge> : !a.saved && !a.sure ? <Badge tone="warning">Please check</Badge> : null}
                  {canWrite && changed ? (
                    <Button type="button" disabled={busy} onClick={() => void write(saveCategoryAction, { id: a.id, category: value })} aria-label={`Confirm ${a.name}`}>
                      Confirm
                    </Button>
                  ) : null}
                </div>
              </td>
            </tr>
          );
        })}
      />
    </section>
  );
}

/** Everything BookOne follows for this company, as the header of each screen says it. */
function FollowedCard({ data }: { data: StatementAdmin }) {
  return (
    <section className="ux-card" aria-labelledby="ast-followed-title">
      <header className="ux-card-head">
        <h2 id="ast-followed-title">What BookOne follows for you</h2>
        <span>With the standard saved above</span>
      </header>
      <PagedTable
        className="table ast-followed"
        head={
          <tr>
            <th>Area</th>
            <th>Standard or law</th>
            <th>What BookOne does</th>
          </tr>
        }
        rows={STANDARD_AREAS.map((area) => {
          const n = standardNote(area, data.standard, data.now ? 'slfrs18' : 'classic');
          return (
            <tr key={area}>
              <td>{n.area}</td>
              <td>{n.full}</td>
              <td>{n.text}</td>
            </tr>
          );
        })}
      />
    </section>
  );
}

export function AccountingStandardScreen({ data, canWrite }: { data: StatementAdmin; canWrite: boolean }) {
  return (
    <div className="ux-page ast-page">
      <header className="ux-head">
        <div className="ux-head-text">
          <div>
            <h1 className="page-title">Accounting standard</h1>
            <p>Choose how your financial statements are laid out. Your books do not change.</p>
          </div>
        </div>
      </header>
      <StandardCard data={data} canWrite={canWrite} />
      <FollowedCard data={data} />
      {data.standard === 'slfrs' && !data.financeBusiness ? <CategoriesCard data={data} canWrite={canWrite} /> : null}
    </div>
  );
}
