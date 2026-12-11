'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  addAssetFromPurchase,
  addOpeningAsset,
  disposeAsset,
  removeAsset,
  runDepreciation,
  saveAssetCategory,
  saveAssetDetails,
  saveAssetSettings,
  setUpStandardCategories,
} from '@/app/actions/assets';
import { formatLKR2 } from '@/components/module/list-page';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Button } from '@/components/ui/bookone-ui';
import { DateField } from '@/components/ui/date-field';
import { withFormPending } from '@/components/ui/form-busy';
import { SelectField } from '@/components/ui/select-field';
import { AmountField, TextField } from '@/components/ui/text-field';
import { useOperationKey } from '@/lib/use-operation-key';
import { lifeWords } from '@/lib/asset-category-list';

const num = (raw: string) => {
  const t = raw.replace(/,/g, '').trim();
  return t === '' ? undefined : Number(t);
};

type Account = { code: string; name: string; type: string };
type Category = {
  id: string;
  name: string;
  kind: string;
  method: string;
  lifeMonths: number | null;
  rateBp: number | null;
  cost: { code: string; name: string };
  accumulated: { code: string } | null;
  expense: { code: string } | null;
  disposal: { code: string };
  assets: number;
};

/** "AST-000004" or "AST-000004 to AST-000013". */
const tagWords = (tags: string[]) => (tags.length > 1 ? `${tags[0]} to ${tags[tags.length - 1]}` : (tags[0] ?? ''));

/** Explains the separate-assets count with the share each gets. */
function copyHelp(copies: string, cost: string) {
  const n = Number(copies);
  if (!Number.isInteger(n) || n <= 1) return 'More than 1 makes that many assets, each with its own tag.';
  const total = Number(cost);
  return total > 0 ? `${n} assets with their own tags, about ${formatLKR2(Math.floor((total * 100) / n) / 100)} each.` : `${n} assets with their own tags; the cost is shared evenly.`;
}

const accountOptions = (list: Account[], types: string[]) =>
  list.filter((a) => types.includes(a.type)).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }));

function Message({ error }: { error: string | null }) {
  return error ? (
    <p className="field-error asset-msg" role="alert">
      {error}
    </p>
  ) : null;
}

/** The company's rules: when depreciation starts, the tag prefix and how often assets are verified (phase C). */
export function AssetSettingsForm({ settings, canWrite }: { settings: { depreciationStart: string; tagPrefix: string; verifyEveryMonths: number }; canWrite: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rule, setRule] = useState(settings.depreciationStart);
  const [prefix, setPrefix] = useState(settings.tagPrefix);
  const [every, setEvery] = useState(String(settings.verifyEveryMonths));
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await saveAssetSettings({ depreciationStart: rule as 'next_month', tagPrefix: prefix, verifyEveryMonths: Number(every) });
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: 'Fixed asset rules saved.' });
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Fixed asset rules">
      <div className="ux-card-head">
        <h2>Fixed asset rules</h2>
        <span>Apply to assets added from now on · accounts and lives are set on each Asset category</span>
      </div>
      <div className="ux-card-body ux-form-grid asset-grid">
        <SelectField
          id="asset-start"
          label="Depreciation starts"
          value={rule}
          onChange={setRule}
          options={[
            { value: 'next_month', label: 'The month after purchase' },
            { value: 'same_month', label: 'The month of purchase' },
          ]}
          disabled={!canWrite}
          disabledReason="Your job cannot change fixed assets."
        />
        <TextField id="asset-prefix" label="Tag prefix" value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} maxLength={10} help="Tags read like AST-000001." disabled={!canWrite} />
        <SelectField
          id="asset-verify-every"
          label="Verify assets every"
          value={every}
          onChange={setEvery}
          options={[
            { value: '3', label: '3 months' },
            { value: '6', label: '6 months' },
            { value: '12', label: '12 months (recommended)' },
            { value: '24', label: '24 months' },
            { value: '0', label: 'No reminders' },
            ...(['0', '3', '6', '12', '24'].includes(String(settings.verifyEveryMonths)) ? [] : [{ value: String(settings.verifyEveryMonths), label: `${settings.verifyEveryMonths} months` }]),
          ]}
          help="An asset is due this long after it was last verified, or after it was bought."
          disabled={!canWrite}
          disabledReason="Your job cannot change fixed assets."
        />
      </div>
      <Message error={error} />
      {canWrite ? (
        <div className="ux-card-foot">
          <Button type="submit" variant="primary" disabled={pending}>
            Save rules
          </Button>
        </div>
      ) : null}
    </form>
  );
}

/** Creates the usual fixed asset accounts and three categories, for a company starting with none. */
export function StandardCategoriesButton({ extra }: { extra?: React.ReactNode } = {}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await setUpStandardCategories();
        if (!r.ok) return setError(r.error);
        pushStatusToast({
          kind: 'success',
          message: r.accounts.length ? `${r.categories} categories added, with new accounts ${r.accounts.join(', ')}.` : `${r.categories} categories added.`,
        });
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={run} aria-label="Start with the usual categories">
      <div className="ux-card-head">
        <h2>Start with the usual categories</h2>
        <span>You can change or add categories after</span>
      </div>
      <div className="ux-card-body">
        <p className="asset-lead">
          Adds Furniture and equipment (5 years), Motor vehicles (5 years) and Computers and IT equipment (3 years), straight line, with their cost and accumulated depreciation accounts
          (1500–1550), Depreciation (6950) and Gain or loss on disposal of assets (6960). Accounts you already have with these names are used; nothing is posted.
        </p>
      </div>
      <Message error={error} />
      <div className="ux-card-foot">
        {extra}
        <Button type="submit" variant="primary" disabled={pending}>
          Add the usual categories
        </Button>
      </div>
    </form>
  );
}

/** A category: its accounts and how its assets lose value. */
export function CategoryForm({ category, accounts, canWrite }: { category: Category | null; accounts: Account[]; canWrite: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState(category?.name ?? '');
  const [kind, setKind] = useState(category?.kind ?? 'equipment');
  const [method, setMethod] = useState(category?.method ?? 'straight_line');
  const [life, setLife] = useState(category?.lifeMonths ? String(category.lifeMonths) : '60');
  const [rate, setRate] = useState(category?.rateBp ? String(category.rateBp / 100) : '20');
  const [cost, setCost] = useState(category?.cost.code ?? '');
  const [acc, setAcc] = useState(category?.accumulated?.code ?? '');
  const [exp, setExp] = useState(category?.expense?.code ?? '');
  const [dis, setDis] = useState(category?.disposal.code ?? '');
  const [error, setError] = useState<string | null>(null);
  const locked = Boolean(category && category.assets > 0);
  const depreciates = method !== 'none';

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await saveAssetCategory({
          id: category?.id,
          name,
          kind: kind as 'equipment',
          method: method as 'straight_line',
          lifeMonths: method === 'none' ? undefined : num(life),
          ratePercent: method === 'reducing_balance' ? num(rate) : undefined,
          costAccountCode: cost,
          accumulatedAccountCode: depreciates ? acc : undefined,
          expenseAccountCode: depreciates ? exp : undefined,
          disposalAccountCode: dis,
        });
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: `Category ${name} saved.` });
        router.push('/assets/categories');
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label={category ? `Edit ${category.name}` : 'New category'}>
      <div className="ux-card-head">
        <h2>{category ? `Edit ${category.name}` : 'New category'}</h2>
        <span>Accounts and depreciation for a group of assets</span>
      </div>
      <div className="ux-card-body ux-form-grid asset-grid">
        <TextField id="cat-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required disabled={!canWrite} />
        <SelectField
          id="cat-kind"
          label="Kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'equipment', label: 'Equipment and furniture' },
            { value: 'vehicle', label: 'Vehicles' },
            { value: 'building', label: 'Buildings' },
            { value: 'land', label: 'Land' },
            { value: 'software', label: 'Software' },
            { value: 'intangible', label: 'Website, domain or trademark' },
          ]}
          disabled={!canWrite}
        />
        <SelectField
          id="cat-method"
          label="Depreciation"
          value={method}
          onChange={setMethod}
          options={[
            { value: 'straight_line', label: 'Straight line' },
            { value: 'reducing_balance', label: 'Reducing balance' },
            { value: 'none', label: 'Not depreciated (land)' },
          ]}
          disabled={!canWrite}
        />
        {depreciates ? (
          <TextField
            id="cat-life"
            label={method === 'straight_line' ? 'Useful life (months)' : 'Useful life (months, optional)'}
            inputMode="numeric"
            value={life}
            onChange={(e) => setLife(e.target.value)}
            required={method === 'straight_line'}
            help={lifeWords(Number(life)) || 'e.g. 60 months = 5 years.'}
            disabled={!canWrite}
          />
        ) : null}
        {method === 'reducing_balance' ? (
          <TextField id="cat-rate" label="Yearly rate (%)" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} required disabled={!canWrite} />
        ) : null}
        <SelectField
          id="cat-cost"
          label="Cost account"
          value={cost}
          onChange={setCost}
          options={accountOptions(accounts, ['asset'])}
          required
          help={locked ? 'Kept while the category has assets.' : 'Where bills for these assets are posted, e.g. 1500.'}
          disabled={!canWrite || locked}
          disabledReason={locked ? 'A category with assets keeps its accounts.' : undefined}
        />
        {depreciates ? (
          <>
            <SelectField
              id="cat-acc"
              label="Accumulated depreciation account"
              value={acc}
              onChange={setAcc}
              options={accountOptions(accounts, ['asset']).filter((o) => o.value !== cost)}
              required
              disabled={!canWrite || locked}
              disabledReason={locked ? 'A category with assets keeps its accounts.' : undefined}
            />
            <SelectField id="cat-exp" label="Depreciation expense account" value={exp} onChange={setExp} options={accountOptions(accounts, ['expense'])} required disabled={!canWrite} />
          </>
        ) : null}
        <SelectField
          id="cat-dis"
          label="Gain or loss on disposal account"
          value={dis}
          onChange={setDis}
          options={accountOptions(accounts, ['expense', 'revenue', 'income'])}
          required
          disabled={!canWrite}
        />
      </div>
      <Message error={error} />
      {canWrite ? (
        <div className="ux-card-foot">
          <Button type="submit" variant="primary" disabled={pending || !name.trim() || !cost || !dis}>
            Save category
          </Button>
        </div>
      ) : null}
    </form>
  );
}

/** Add one asset from what a purchase put on a cost account. */
export function AddFromPurchaseForm({
  source,
  categories,
}: {
  source: { transactionId: string; accountCode: string; left: number; label: string; date: string };
  categories: Category[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [operationKey] = useOperationKey();
  const fitting = categories.filter((c) => c.cost.code === source.accountCode);
  const [categoryId, setCategoryId] = useState(fitting[0]?.id ?? '');
  const category = fitting.find((c) => c.id === categoryId);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [copies, setCopies] = useState('1');
  const [cost, setCost] = useState(source.left.toFixed(2));
  const [residual, setResidual] = useState('0');
  const [life, setLife] = useState(category?.lifeMonths ? String(category.lifeMonths) : '');
  const [serial, setSerial] = useState('');
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await addAssetFromPurchase({
          transactionId: source.transactionId,
          categoryId,
          name,
          quantity: num(quantity) ?? 1,
          copies: num(copies) ?? 1,
          cost: num(cost) ?? 0,
          residual: num(residual) ?? 0,
          lifeMonths: category?.method === 'none' ? undefined : num(life),
          serialNumber: serial,
          operationKey,
        });
        if (!r.ok) return setError(r.error);
        const left = Math.round((source.left - (num(cost) ?? 0)) * 100) / 100;
        pushStatusToast({
          kind: 'success',
          message: `${r.tags.length > 1 ? `${r.tags.length} assets added: ${tagWords(r.tags)}.` : `${tagWords(r.tags)} added.`}${left > 0 ? ` ${formatLKR2(left)} of this purchase is left to add.` : ''}`,
        });
        if (left > 0) router.refresh();
        else router.push('/assets');
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Add from a purchase">
      <div className="ux-card-head">
        <h2>Add from {source.label}</h2>
        <span>
          {formatLKR2(source.left)} on {source.accountCode} not yet in the register · bought {source.date}
        </span>
      </div>
      <div className="ux-card-body ux-form-grid asset-grid">
        <SelectField
          id="asset-category"
          label="Category"
          value={categoryId}
          onChange={(v) => {
            setCategoryId(v);
            const c = fitting.find((x) => x.id === v);
            if (c?.lifeMonths) setLife(String(c.lifeMonths));
          }}
          options={fitting.map((c) => ({ value: c.id, label: c.name }))}
          required
          emptyReason={`No category uses account ${source.accountCode}; add one under Asset categories.`}
        />
        <TextField id="asset-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required help="e.g. Banquet chairs, Toyota Hiace WP-1234." />
        <TextField
          id="asset-copies"
          label="Separate assets"
          inputMode="numeric"
          value={copies}
          onChange={(e) => setCopies(e.target.value)}
          help={copyHelp(copies, cost)}
        />
        <TextField id="asset-qty" label={Number(copies) > 1 ? 'Units in each' : 'Units'} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} help="Or keep 200 chairs as one asset of 200 units." />
        <AmountField id="asset-cost" label={Number(copies) > 1 ? 'Cost of them all' : 'Cost'} value={cost} onChange={(e) => setCost(e.target.value)} required help="Without claimable VAT." />
        <AmountField id="asset-residual" label="Residual value" value={residual} onChange={(e) => setResidual(e.target.value)} help="What it is worth at the end of its life; often 0." />
        {category?.method !== 'none' ? (
          <TextField id="asset-life" label="Useful life (months)" inputMode="numeric" value={life} onChange={(e) => setLife(e.target.value)} help="From the category; change it for this asset if needed." />
        ) : null}
        {Number(copies) > 1 ? null : <TextField id="asset-serial" label="Serial or registration number" value={serial} onChange={(e) => setSerial(e.target.value)} maxLength={80} />}
      </div>
      <Message error={error} />
      <div className="ux-card-foot">
        <Button type="submit" variant="primary" disabled={pending || !categoryId || !name.trim()}>
          Add to the register
        </Button>
      </div>
    </form>
  );
}

/** An asset owned before BookOne: in the opening balances already, or posted now against equity. */
export function OpeningAssetForm({ categories, today, categoryId: initialCategory }: { categories: Category[]; today: string; categoryId?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [operationKey, resetKey] = useOperationKey();
  const [categoryId, setCategoryId] = useState(categories.find((c) => c.id === initialCategory)?.id ?? categories[0]?.id ?? '');
  const category = categories.find((c) => c.id === categoryId);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [copies, setCopies] = useState('1');
  const [added, setAdded] = useState<string[]>([]);
  const [acquiredOn, setAcquiredOn] = useState('');
  const [cost, setCost] = useState('');
  const [accumulated, setAccumulated] = useState('0');
  const [through, setThrough] = useState('');
  const [residual, setResidual] = useState('0');
  const [life, setLife] = useState(category?.lifeMonths ? String(category.lifeMonths) : '');
  const [inBooks, setInBooks] = useState('yes');
  const [entryDate, setEntryDate] = useState(today);
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const another = ((e.nativeEvent as SubmitEvent).submitter as HTMLElement | null)?.dataset.another === '1';
    start(() => {
      void withFormPending(async () => {
        const r = await addOpeningAsset({
          categoryId,
          name,
          quantity: num(quantity) ?? 1,
          copies: num(copies) ?? 1,
          acquiredOn,
          cost: num(cost) ?? 0,
          accumulated: num(accumulated) ?? 0,
          depreciatedThrough: through ? through.slice(0, 7) : undefined,
          residual: num(residual) ?? 0,
          lifeMonths: category?.method === 'none' ? undefined : num(life),
          alreadyInBooks: inBooks === 'yes',
          entryDate: inBooks === 'yes' ? undefined : entryDate,
          operationKey,
        });
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: r.tags.length > 1 ? `${r.tags.length} assets added: ${tagWords(r.tags)}.` : `${tagWords(r.tags)} added to the register.` });
        if (another) {
          // Keep the category, dates and choices; clear what differs from one asset to the next.
          setAdded((list) => [`${tagWords(r.tags)} ${name}`, ...list].slice(0, 8));
          setName('');
          setCost('');
          setAccumulated('0');
          setQuantity('1');
          setCopies('1');
          resetKey();
          router.refresh();
          return;
        }
        router.push('/assets');
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" onSubmit={save} aria-label="Add an asset owned before BookOne">
      <div className="ux-card-head">
        <h2>Asset owned before BookOne</h2>
        <span>Its cost and depreciation to date · Save and add another keeps the category and dates</span>
      </div>
      <div className="ux-card-body ux-form-grid asset-grid">
        <SelectField
          id="open-category"
          label="Category"
          value={categoryId}
          onChange={(v) => {
            setCategoryId(v);
            const c = categories.find((x) => x.id === v);
            if (c?.lifeMonths) setLife(String(c.lifeMonths));
          }}
          options={categories.map((c) => ({ value: c.id, label: c.name }))}
          required
          emptyReason="Add a category first."
        />
        <TextField id="open-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required />
        <TextField id="open-copies" label="Separate assets" inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value)} help={copyHelp(copies, cost)} />
        <TextField id="open-qty" label={Number(copies) > 1 ? 'Units in each' : 'Units'} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        <DateField id="open-acquired" label="Bought on" value={acquiredOn} onChange={setAcquiredOn} required />
        <AmountField id="open-cost" label={Number(copies) > 1 ? 'Cost of them all' : 'Cost'} value={cost} onChange={(e) => setCost(e.target.value)} required />
        <AmountField id="open-residual" label="Residual value" value={residual} onChange={(e) => setResidual(e.target.value)} />
        {category?.method !== 'none' ? (
          <>
            <TextField id="open-life" label="Useful life (months)" inputMode="numeric" value={life} onChange={(e) => setLife(e.target.value)} />
            <AmountField id="open-acc" label={Number(copies) > 1 ? 'Depreciation to date, all together' : 'Depreciation to date'} value={accumulated} onChange={(e) => setAccumulated(e.target.value)} />
            <DateField id="open-through" label="Depreciated up to" value={through} onChange={setThrough} help="A day in the last month that depreciation covers; BookOne depreciates the months after it." />
          </>
        ) : null}
        <SelectField
          id="open-books"
          label="Already in the opening balances?"
          value={inBooks}
          onChange={setInBooks}
          options={[
            { value: 'yes', label: 'Yes: register it only' },
            { value: 'no', label: 'No: post it against equity' },
          ]}
          help="Choose No only if the cost is not yet in the books."
        />
        {inBooks === 'no' ? <DateField id="open-entry" label="Entry date" value={entryDate} onChange={setEntryDate} required /> : null}
      </div>
      <Message error={error} />
      {added.length ? (
        <p className="asset-added" role="status">
          Added this session: {added.join(', ')}
        </p>
      ) : null}
      <div className="ux-card-foot">
        <Button type="submit" variant="secondary" disabled={pending || !categoryId || !name.trim() || !acquiredOn || !cost} data-another="1">
          Save and add another
        </Button>
        <Button type="submit" variant="primary" disabled={pending || !categoryId || !name.trim() || !acquiredOn || !cost}>
          Add to the register
        </Button>
      </div>
    </form>
  );
}

/** Post the month's depreciation shown in the preview. */
export function RunDepreciationForm({ month, total, count }: { month: string; total: number; count: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [operationKey] = useOperationKey();
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const ok = await askConfirm({
          title: `Post depreciation of ${formatLKR2(total)} for ${month}?`,
          message: `One entry for ${count} asset${count === 1 ? '' : 's'}, dated the last day of the month. It stays as it is once posted.`,
          confirmLabel: 'Post depreciation',
        });
        if (!ok) return;
        const r = await runDepreciation({ month, operationKey });
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: `Depreciation for ${month} posted: ${formatLKR2(r.total)}.` });
        router.push('/assets');
        router.refresh();
      });
    });
  }

  return (
    <form onSubmit={save} className="asset-run">
      <Message error={error} />
      <Button type="submit" variant="primary" disabled={pending}>
        Post depreciation for {month}
      </Button>
    </form>
  );
}

/** Sell, scrap, lose, give away or write off some or all units. */
export function DisposeAssetForm({
  asset,
  paymentAccounts,
  today,
}: {
  asset: { id: string; tag: string; units: number; bookValue: number; acquiredOn: string };
  paymentAccounts: { code: string; name: string }[];
  today: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [operationKey, renewKey] = useOperationKey();
  const [kind, setKind] = useState('write_off');
  const [units, setUnits] = useState(String(asset.units));
  const [date, setDate] = useState(today);
  const [proceeds, setProceeds] = useState('');
  const [account, setAccount] = useState(paymentAccounts.find((a) => a.code === '1100')?.code ?? paymentAccounts[0]?.code ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const sale = kind === 'sale';

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const n = num(units) ?? 0;
        const ok = await askConfirm({
          title: `${sale ? 'Sell' : 'Dispose of'} ${n === asset.units ? asset.tag : `${n} of ${asset.units} units of ${asset.tag}`}?`,
          message: 'The cost and its depreciation leave the books and the gain or loss is posted. This cannot be undone here.',
          confirmLabel: sale ? 'Record the sale' : 'Record the disposal',
        });
        if (!ok) return;
        const r = await disposeAsset({
          assetId: asset.id,
          kind: kind as 'sale',
          units: n,
          date,
          proceeds: sale ? (num(proceeds) ?? 0) : 0,
          proceedsAccountCode: sale ? account : undefined,
          reason,
          operationKey,
        });
        if (!r.ok) return setError(r.error);
        renewKey();
        pushStatusToast({ kind: 'success', message: `${asset.tag}: ${r.gain >= 0 ? `gain ${formatLKR2(r.gain)}` : `loss ${formatLKR2(-r.gain)}`} posted.` });
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" id="dispose" onSubmit={save} aria-label="Dispose of this asset">
      <div className="ux-card-head">
        <h2>Dispose</h2>
        <span>Book value now {formatLKR2(asset.bookValue)}</span>
      </div>
      <div className="ux-card-body ux-form-grid asset-grid">
        <SelectField
          id="dis-kind"
          label="What happened"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'write_off', label: 'Written off (broken, missing)' },
            { value: 'sale', label: 'Sold' },
            { value: 'scrap', label: 'Scrapped' },
            { value: 'loss', label: 'Lost or stolen' },
            { value: 'donation', label: 'Given away' },
          ]}
        />
        {asset.units > 1 ? (
          <TextField id="dis-units" label={`Units (of ${asset.units})`} inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value)} required />
        ) : null}
        <DateField id="dis-date" label="Date" value={date} onChange={setDate} required error={date && date < asset.acquiredOn ? `Bought on ${asset.acquiredOn}.` : undefined} />
        {sale ? (
          <>
            <AmountField id="dis-proceeds" label="Sold for" value={proceeds} onChange={(e) => setProceeds(e.target.value)} required />
            <SelectField
              id="dis-account"
              label="Paid into"
              value={account}
              onChange={setAccount}
              options={paymentAccounts.map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }))}
              required
              emptyReason="Add a bank or cash account first."
            />
          </>
        ) : null}
        <TextField id="dis-reason" label="Reason" className="asset-wide" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </div>
      <Message error={error} />
      <div className="ux-card-foot">
        <Button type="submit" variant="primary" disabled={pending || !date || (sale && !num(proceeds))}>
          {sale ? 'Record the sale' : 'Record the disposal'}
        </Button>
      </div>
    </form>
  );
}

/** Name, serial and note; the money facts stay. */
export function AssetDetailsForm({
  asset,
  canRemove,
}: {
  asset: { id: string; tag: string; name: string; serialNumber: string | null; note: string | null };
  canRemove: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState(asset.name);
  const [serial, setSerial] = useState(asset.serialNumber ?? '');
  const [note, setNote] = useState(asset.note ?? '');
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const r = await saveAssetDetails({ id: asset.id, name, serialNumber: serial, note });
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: `${asset.tag} saved.` });
        router.refresh();
      });
    });
  }

  function remove() {
    setError(null);
    start(() => {
      void withFormPending(async () => {
        const ok = await askConfirm({
          title: `Remove ${asset.tag} from the register?`,
          message: 'Only for an asset added by mistake. Nothing is posted; its purchase stays in the books and can be added again.',
          confirmLabel: 'Remove from the register',
        });
        if (!ok) return;
        const r = await removeAsset(asset.id);
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: `${asset.tag} removed from the register.` });
        router.push('/assets');
        router.refresh();
      });
    });
  }

  return (
    <form className="ux-card" id="details" onSubmit={save} aria-label="Details">
      <div className="ux-card-head">
        <h2>Details</h2>
        <span>The cost and life stay as they are</span>
      </div>
      <div className="ux-card-body ux-form-grid asset-grid">
        <TextField id="det-name" label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required />
        <TextField id="det-serial" label="Serial or registration number" value={serial} onChange={(e) => setSerial(e.target.value)} maxLength={80} />
        <TextField id="det-note" label="Note" className="asset-wide" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </div>
      <Message error={error} />
      <div className="ux-card-foot asset-foot">
        {canRemove ? (
          <Button type="button" variant="ghost" onClick={remove} disabled={pending}>
            Remove from the register
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" variant="primary" disabled={pending || !name.trim()}>
          Save details
        </Button>
      </div>
    </form>
  );
}
