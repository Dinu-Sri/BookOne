'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { saveStocktakeSchedule, startStocktakeCampaign, stopStocktakeSchedule, type StocktakeScheduleRow } from '@/app/actions/stocktake-schedules';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { Pager } from '@/components/ui/paged-table';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import { DUE_WORDS, REPEAT_LABELS, type RepeatEvery } from '@/lib/stocktake-schedule';

/** Inventory → Stocktakes, Release C2: schedules and starting several places at once. Every write runs under withFormPending. */

function useWrite() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<{ ok: boolean; error?: string } | void>) => {
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await work();
        if (r && !r.ok) setError(r.error ?? 'Nothing was saved.');
      });
    });
  };
  return { router, pending, error, run };
}

type Option = { id: string; label: string };

/** Chips for several places; one line per chip, removable. */
export function PlacePicker({
  id,
  label,
  places,
  chosen,
  setChosen,
  help,
}: {
  id: string;
  label: string;
  places: { id: string; name: string; counting?: string | null }[];
  chosen: string[];
  setChosen: (ids: string[]) => void;
  help?: string;
}) {
  const nameOf = new Map(places.map((p) => [p.id, p.name]));
  return (
    <div className="stk-wide stk-chosen">
      <SelectField
        id={id}
        label={label}
        value=""
        onChange={(v) => {
          if (v && !chosen.includes(v)) setChosen([...chosen, v]);
        }}
        options={places.filter((p) => !chosen.includes(p.id)).map((p) => ({ value: p.id, label: p.counting ? `${p.name} (counting: ${p.counting})` : p.name }))}
        searchable
        required
        placeholder="Add a location…"
        emptyReason={places.length ? 'Every location is chosen.' : 'Add a location first under Company → Locations.'}
        help={help}
      />
      {chosen.length ? (
        <ul className="stk-chips" aria-label={label}>
          {chosen.map((c) => (
            <li key={c}>
              <span>{nameOf.get(c) ?? c}</span>
              <button type="button" className="stk-chip-remove" aria-label={`Remove ${nameOf.get(c) ?? 'location'}`} onClick={() => setChosen(chosen.filter((x) => x !== c))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const REPEAT_OPTIONS = (Object.keys(REPEAT_LABELS) as RepeatEvery[]).map((k) => ({ value: k, label: REPEAT_LABELS[k] }));

export function ScheduleForm({
  schedule,
  places,
  categories,
  today,
}: {
  schedule?: StocktakeScheduleRow;
  places: { id: string; name: string }[];
  categories: Option[];
  today: string;
}) {
  const { router, pending, error, run } = useWrite();
  const [name, setName] = useState(schedule?.name ?? '');
  const [locationIds, setLocationIds] = useState<string[]>(schedule?.locationIds ?? []);
  const [countType, setCountType] = useState<'full' | 'category'>(schedule?.countType ?? 'full');
  const [categoryId, setCategoryId] = useState(schedule?.categoryId ?? '');
  const [repeat, setRepeat] = useState<RepeatEvery>(schedule?.repeatEvery ?? 'month');
  const [nextDue, setNextDue] = useState(schedule?.nextDue ?? today);
  const [remind, setRemind] = useState(String(schedule?.remindDays ?? 3));
  const [note, setNote] = useState(schedule?.note ?? '');

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(async () => {
      const r = await saveStocktakeSchedule({
        id: schedule?.id,
        expectedVersion: schedule?.version,
        name,
        locationIds,
        countType,
        categoryId: countType === 'category' ? categoryId : undefined,
        repeatEvery: repeat,
        nextDue,
        remindDays: Number(remind),
        note,
      });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: schedule ? 'Schedule saved.' : 'Schedule added. It shows under Scheduled and on the dashboard when it is due.' });
        router.push('/inventory/stocktakes?tab=scheduled');
      }
      return r;
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label={schedule ? 'Edit schedule' : 'New schedule'}>
      <div className="ux-card-head">
        <h2>{schedule ? 'Edit schedule' : 'When to count'}</h2>
        {schedule && !schedule.active ? <Badge tone="neutral">Stopped: saving starts it again</Badge> : null}
      </div>
      <div className="ux-card-body ux-form-grid stk-grid">
        <TextField id="sch-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required placeholder="e.g. Month-end count" />
        <SelectField id="sch-repeat" label="Repeat" value={repeat} onChange={(v) => setRepeat(v as RepeatEvery)} options={REPEAT_OPTIONS} required />
        <DateField id="sch-next" label={schedule ? 'Next count' : 'First count'} value={nextDue} onChange={setNextDue} required />
        <PlacePicker
          id="sch-places"
          label="Locations"
          places={places}
          chosen={locationIds}
          setChosen={setLocationIds}
          help="Two or more locations start together as one campaign."
        />
        <SelectField
          id="sch-type"
          label="Count"
          value={countType}
          onChange={(v) => setCountType(v as 'full' | 'category')}
          options={[
            { value: 'full', label: 'Full count: everything at each location' },
            { value: 'category', label: 'A product category' },
          ]}
          required
        />
        {countType === 'category' ? (
          <SelectField
            id="sch-category"
            label="Category"
            value={categoryId}
            onChange={setCategoryId}
            options={categories.map((c) => ({ value: c.id, label: c.label }))}
            searchable
            required
            emptyReason="Add product categories first under Inventory → Categories."
          />
        ) : null}
        <TextField
          id="sch-remind"
          label="Remind (days before)"
          inputMode="numeric"
          value={remind}
          onChange={(e) => setRemind(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
          help="Shown on the dashboard and under Scheduled from then."
        />
        <TextField id="sch-note" label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="stk-wide" placeholder="e.g. Team A counts aisles 1–4" />
      </div>
      {error ? (
        <p className="field-error stk-msg" role="alert">
          {error}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Link href="/inventory/stocktakes?tab=scheduled" className="pdh-quiet">
          Cancel
        </Link>
        <Button
          type="submit"
          variant="primary"
          disabled={pending || name.trim().length < 2 || !locationIds.length || !nextDue || (countType === 'category' && !categoryId)}
        >
          {schedule ? 'Save schedule' : 'Add schedule'}
        </Button>
      </div>
    </form>
  );
}

/** The Scheduled tab: each schedule, when it is next due, and Start now. 10 a page. */
export function ScheduleTable({ schedules, canWrite, today }: { schedules: StocktakeScheduleRow[]; canWrite: boolean; today: string }) {
  const { router, pending, error, run } = useWrite();
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(schedules.length / 10));
  const safe = Math.min(page, pages);

  function startNow(s: StocktakeScheduleRow) {
    run(async () => {
      const ok = await askConfirm({
        title: `Start ${s.name} now?`,
        message: `${s.places.join(', ')}: stock there is held until counting finishes. The count date is today; the next count moves to the next ${
          s.repeatEvery === 'once' ? 'round (none: this schedule then stops)' : 'round'
        }.`,
        confirmLabel: 'Start counting',
      });
      if (!ok) return;
      const r = await startStocktakeCampaign({ scheduleId: s.id, scheduleVersion: s.version, locationIds: s.locationIds, countType: s.countType, categoryId: s.categoryId ?? undefined, accountingDate: today, name: s.name });
      if (r.ok) {
        pushStatusToast({ kind: 'success', message: r.reference ? `${r.reference} started: ${r.sessionIds.length} counts.` : 'Counting started.' });
        router.push(r.campaignId ? `/inventory/stocktakes?campaign=${r.campaignId}` : `/inventory/stocktakes/${r.sessionIds[0]}`);
      }
      return r;
    });
  }
  function stop(s: StocktakeScheduleRow) {
    run(async () => {
      const ok = await askConfirm({ title: `Stop ${s.name}?`, message: 'No more reminders. It stays on the list; edit and save it to start it again.', confirmLabel: 'Stop schedule', tone: 'danger' });
      if (!ok) return;
      const r = await stopStocktakeSchedule({ id: s.id, expectedVersion: s.version });
      if (r.ok) router.refresh();
      return r;
    });
  }

  return (
    <>
      <div className="table-wrap">
        <table className="table stk-table">
          <thead>
            <tr>
              <th>Schedule</th>
              <th>Locations</th>
              <th>Count</th>
              <th>Repeat</th>
              <th>Next count</th>
              <th>Status</th>
              {canWrite ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {schedules.slice((safe - 1) * 10, safe * 10).map((s) => (
              <tr key={s.id} className={s.active ? undefined : 'stk-row-muted'}>
                <td className="stk-sched-name">
                  <strong>{s.name}</strong>
                  {s.lastCampaign ? (
                    <Link href={`/inventory/stocktakes?campaign=${s.lastCampaign.id}`} className="stk-sku">
                      Last: {s.lastCampaign.reference}
                    </Link>
                  ) : s.lastStartedAt ? (
                    <span className="stk-sku">Last started {s.lastStartedAt.slice(0, 10)}</span>
                  ) : null}
                </td>
                <td className="stk-sched-places">{s.places.join(', ')}</td>
                <td className="stk-nowrap">{s.countType === 'category' ? `Category: ${s.categoryName ?? '—'}` : 'Full count'}</td>
                <td className="stk-nowrap">{REPEAT_LABELS[s.repeatEvery]}</td>
                <td className="stk-nowrap">{s.active ? (s.nextDue ?? '—') : '—'}</td>
                <td>{s.active && s.due ? <Badge tone={DUE_WORDS[s.due].tone}>{DUE_WORDS[s.due].word}</Badge> : <Badge tone="neutral">Stopped</Badge>}</td>
                {canWrite ? (
                  <td className="stk-row-actions">
                    <div className="stk-action-group">
                    {s.active ? (
                      <Button type="button" variant={s.due === 'due' || s.due === 'overdue' ? 'primary' : 'secondary'} onClick={() => startNow(s)} disabled={pending}>
                        Start now
                      </Button>
                    ) : null}
                    <Link href={`/inventory/stocktakes/schedules/${s.id}`} className="pdh-quiet">
                      Edit
                    </Link>
                    {s.active ? (
                      <button type="button" className="pdh-quiet stk-link-button" onClick={() => stop(s)} disabled={pending}>
                        Stop
                      </button>
                    ) : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error ? (
        <p className="field-error stk-msg" role="alert">
          {error}
        </p>
      ) : null}
      <Pager total={schedules.length} page={safe} setPage={setPage} />
    </>
  );
}

/** The aside of the schedule screens. */
export function ScheduleGuide() {
  return (
    <aside className="ux-guide" aria-label="How schedules work">
      <h2>How it works</h2>
      <p>
        <strong>Reminders:</strong> from the days before you choose, the schedule shows as due under Stocktakes → Scheduled and on the
        dashboard. Overdue counts are red.
      </p>
      <p>
        <strong>Start now:</strong> starts the count at every chosen place together (one campaign) and moves the schedule to its next date.
        Missed rounds are skipped, not stacked up.
      </p>
      <p>
        <strong>Nothing counts on its own:</strong> a person starts each count, because the places are held while they are counted.
      </p>
    </aside>
  );
}
