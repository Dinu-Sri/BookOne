'use client';

import { useState } from 'react';
import {
  addSuggestedDepartmentsAction,
  saveDepartmentAction,
  setAccountNeedsDepartmentAction,
  setDepartmentModeAction,
  setDepartmentStatusAction,
  setUsualDepartmentAction,
} from '@/app/actions/departments';
import { useSupportWrite } from '@/components/support/use-write';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { PagedTable } from '@/components/ui/paged-table';
import { ScreenTabs } from '@/components/ui/screen-tabs';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';
import type { DepartmentsAdmin, DepartmentSettingMode } from '@/lib/department-admin';
import { departmentLabel, departmentTree, type DepartmentRow } from '@/lib/department-words';

const MODES: { value: DepartmentSettingMode; label: string; text: string }[] = [
  { value: 'off', label: 'Off', text: 'No form asks for a department.' },
  { value: 'optional', label: 'On, optional', text: 'Forms show a Department field. It can stay empty.' },
  { value: 'warn', label: 'On, ask when empty', text: 'A form asks once. The person can answer "No department".' },
  { value: 'required', label: 'On, always needed', text: 'A form with income or an expense does not save without a department.' },
];

type Row = DepartmentsAdmin['departments'][number];

function DepartmentForm({ row, main, done }: { row?: Row; main: DepartmentRow[]; done: () => void }) {
  const { write, busy } = useSupportWrite();
  const [name, setName] = useState(row?.name ?? '');
  const [code, setCode] = useState(row?.code ?? '');
  const [parentId, setParentId] = useState(row?.parentId ?? '');
  const hasSubs = Boolean(row) && main.some((d) => d.parentId === row!.id);
  return (
    <form
      className="ux-card-body dep-form"
      aria-label={row ? `Edit ${row.name}` : 'New department'}
      onSubmit={(e) => {
        e.preventDefault();
        void write(saveDepartmentAction, { id: row?.id ?? '', name, code, parentId }, done);
      }}
    >
      <TextField id="dep-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Sales" required />
      <TextField id="dep-code" label="Code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} placeholder="Optional" />
      <SelectField
        id="dep-parent"
        label="Part of"
        value={parentId}
        onChange={setParentId}
        disabled={hasSubs}
        disabledReason="It has sub-departments of its own."
        options={[{ value: '', label: 'Nothing (a main department)' }, ...main.filter((d) => !d.parentId && d.status === 'active' && d.id !== row?.id).map((d) => ({ value: d.id, label: departmentLabel(d) }))]}
      />
      <div className="dep-actions">
        <Button type="button" onClick={done}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={busy}>
          {row ? 'Save' : 'Add'}
        </Button>
      </div>
    </form>
  );
}

function ListPanel({ data, canWrite }: { data: DepartmentsAdmin; canWrite: boolean }) {
  const { write, busy } = useSupportWrite();
  const [editing, setEditing] = useState<string | null>(null);
  const [archived, setArchived] = useState(false);
  const shown = departmentTree(data.departments.filter((d) => (d.status === 'archived') === archived));
  const row = data.departments.find((d) => d.id === editing);
  const archivedCount = data.departments.filter((d) => d.status === 'archived').length;

  async function change(d: Row, status: 'active' | 'archived') {
    if (status === 'archived') {
      const yes = await askConfirm({ title: `Archive ${d.name}?`, message: 'It can no longer be chosen. Past entries keep it, and you can restore it.', confirmLabel: 'Archive' });
      if (!yes) return;
    }
    void write(setDepartmentStatusAction, { id: d.id, status });
  }

  return (
    <section className="ux-card" aria-labelledby="dep-list-title">
      <header className="ux-card-head">
        <h2 id="dep-list-title">{archived ? 'Archived departments' : 'Departments'}</h2>
        <div className="dep-actions">
          {archivedCount || archived ? (
            <Button type="button" onClick={() => { setArchived(!archived); setEditing(null); }}>
              {archived ? 'Show in use' : `Show archived (${archivedCount})`}
            </Button>
          ) : null}
          {canWrite && !archived ? (
            <Button variant="primary" type="button" onClick={() => setEditing('new')} disabled={editing === 'new'}>
              New department
            </Button>
          ) : null}
        </div>
      </header>
      {editing === 'new' || row ? <DepartmentForm key={editing} row={row} main={data.departments} done={() => setEditing(null)} /> : null}
      {shown.length === 0 ? (
        <div className="ux-empty">
          <strong>{archived ? 'Nothing is archived.' : 'No departments yet.'}</strong>
          {archived ? null : <span>Add the parts of your business whose income and costs you want to see apart: Sales, Workshop, Office.</span>}
          {canWrite && !archived && data.suggested.length ? (
            <Button type="button" disabled={busy} onClick={() => void write(addSuggestedDepartmentsAction, {})}>
              Use the {data.suggested.length} from Fixed assets
            </Button>
          ) : null}
        </div>
      ) : (
        <PagedTable
          className="table"
          head={
            <tr>
              <th>Name</th>
              <th>Code</th>
              <th />
            </tr>
          }
          rows={shown.map((d) => (
            <tr key={d.id}>
              <td>
                <span className={d.level ? 'dep-row-sub' : undefined}>{d.name}</span>
              </td>
              <td>{d.code ?? '—'}</td>
              <td>
                {canWrite ? (
                  <div className="dep-actions">
                    {archived ? null : (
                      <Button type="button" onClick={() => setEditing(d.id)} aria-label={`Edit ${d.name}`}>
                        Edit
                      </Button>
                    )}
                    <Button type="button" disabled={busy} onClick={() => void change(d, archived ? 'active' : 'archived')} aria-label={`${archived ? 'Restore' : 'Archive'} ${d.name}`}>
                      {archived ? 'Restore' : 'Archive'}
                    </Button>
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        />
      )}
    </section>
  );
}

function SettingsPanel({ data, canWrite }: { data: DepartmentsAdmin; canWrite: boolean }) {
  const { write, busy } = useSupportWrite();
  const [mode, setMode] = useState<string>(data.mode);
  return (
    <form
      className="ux-card"
      aria-label="Department settings"
      onSubmit={(e) => {
        e.preventDefault();
        void write(setDepartmentModeAction, { mode });
      }}
    >
      <header className="ux-card-head">
        <h2>Track departments</h2>
      </header>
      <div className="ux-card-body stack" style={{ gap: 16 }}>
        <SelectField id="dep-mode" label="Department on forms" value={mode} onChange={setMode} disabled={!canWrite} options={MODES.map(({ value, label }) => ({ value, label }))} help={MODES.find((m) => m.value === mode)?.text} />
        <p className="field-help">
          Entries BookOne makes by itself, such as website orders and depreciation, are never stopped. They take the usual department of the location or person.
        </p>
        {canWrite ? (
          <div className="dep-actions">
            <Button variant="primary" type="submit" disabled={busy || mode === data.mode}>
              Save
            </Button>
          </div>
        ) : null}
      </div>
    </form>
  );
}

function UsualPanel({ data, canWrite }: { data: DepartmentsAdmin; canWrite: boolean }) {
  const { write, busy } = useSupportWrite();
  const inUse = departmentTree(data.departments.filter((d) => d.status === 'active'));
  const options = [{ value: '', label: 'None' }, ...inUse.map((d) => ({ value: d.id, label: departmentLabel(d) }))];
  const table = (of: 'location' | 'person', title: string, note: string, rows: DepartmentsAdmin['places']) => (
    <section className="ux-card" aria-label={title}>
      <header className="ux-card-head">
        <h2>{title}</h2>
        <span>{note}</span>
      </header>
      {rows.length === 0 ? (
        <div className="ux-empty">
          <strong>None yet.</strong>
        </div>
      ) : (
        <PagedTable
          className="table"
          head={
            <tr>
              <th>Name</th>
              <th>Usual department</th>
            </tr>
          }
          rows={rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>
                <SelectField
                  id={`usual-${r.id}`}
                  label={`Usual department of ${r.name}`}
                  className="dep-usual"
                  value={inUse.some((d) => d.id === r.departmentId) ? r.departmentId! : ''}
                  disabled={!canWrite || busy}
                  onChange={(departmentId) => void write(setUsualDepartmentAction, { of, id: r.id, departmentId })}
                  options={options}
                />
              </td>
            </tr>
          ))}
        />
      )}
    </section>
  );
  return (
    <div className="stack" style={{ gap: 16 }}>
      {table('location', 'Locations', 'Used first when an entry names no department', data.places)}
      {table('person', 'People', 'Used when the location has none', data.people)}
    </div>
  );
}

function AccountsPanel({ data, canWrite }: { data: DepartmentsAdmin; canWrite: boolean }) {
  const { write, busy } = useSupportWrite();
  const [pick, setPick] = useState('');
  const always = data.accounts.filter((a) => a.always);
  return (
    <section className="ux-card" aria-labelledby="dep-accounts-title">
      <header className="ux-card-head">
        <h2 id="dep-accounts-title">Accounts that always need a department</h2>
        <span>Also when the setting is optional</span>
      </header>
      {canWrite ? (
        <form
          className="ux-card-body dep-account-form"
          aria-label="Add an account"
          onSubmit={(e) => {
            e.preventDefault();
            void write(setAccountNeedsDepartmentAction, { id: pick, always: '1' }, () => setPick(''));
          }}
        >
          <SelectField id="dep-account" label="Account" placeholder="Choose an income or expense account…" value={pick} onChange={setPick} options={data.accounts.filter((a) => !a.always).map((a) => ({ value: a.id, label: a.label }))} searchable />
          <Button variant="secondary" type="submit" disabled={busy || !pick}>
            Add
          </Button>
        </form>
      ) : null}
      {always.length === 0 ? (
        <div className="ux-empty">
          <strong>No accounts yet.</strong>
          <span>Salaries is a common one.</span>
        </div>
      ) : (
        <PagedTable
          className="table"
          head={
            <tr>
              <th>Account</th>
              <th />
            </tr>
          }
          rows={always.map((a) => (
            <tr key={a.id}>
              <td>{a.label}</td>
              <td>
                {canWrite ? (
                  <div className="dep-actions">
                    <Button type="button" disabled={busy} aria-label={`Remove ${a.label}`} onClick={() => void write(setAccountNeedsDepartmentAction, { id: a.id, always: '0' })}>
                      Remove
                    </Button>
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        />
      )}
    </section>
  );
}

export function DepartmentsScreen({ data, canWrite }: { data: DepartmentsAdmin; canWrite: boolean }) {
  return (
    <ScreenTabs
      label="Departments"
      initial="list"
      head={
        data.mode === 'off' ? (
          <p className="field-help dep-off">
            <Badge tone="neutral">Off</Badge> No form asks for a department yet. Turn them on under Settings.
          </p>
        ) : null
      }
      tabs={[
        { id: 'list', label: 'List' },
        { id: 'settings', label: 'Settings' },
        { id: 'usual', label: 'Usual departments' },
        { id: 'accounts', label: 'Accounts' },
      ]}
      panels={{
        list: <ListPanel data={data} canWrite={canWrite} />,
        settings: <SettingsPanel key={data.mode} data={data} canWrite={canWrite} />,
        usual: <UsualPanel data={data} canWrite={canWrite} />,
        accounts: <AccountsPanel data={data} canWrite={canWrite} />,
      }}
    />
  );
}
