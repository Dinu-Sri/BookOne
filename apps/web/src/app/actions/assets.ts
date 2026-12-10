'use server';

/**
 * Fixed assets, phase A (docs/ASSETS_MODULE_DESIGN.md sections 5, 6 and 11): categories, the register, assets from purchases and
 * opening assets, monthly depreciation and disposal. Every entry goes through ledger-core; guard G17 keeps the history.
 */
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireTenantContext } from '@bookone/auth';
import { accounts, and, db, eq, isNull, sql, withTenantContext } from '@bookone/db';
import { childKey, postOperation } from '@bookone/ledger-core';
import { assertPermission } from '@/lib/access';
import { depreciationBrands } from '@/lib/asset-tracking';
import { planStandardAssetSetup, addMonths, assetNow, assetTag, depreciationFor, depreciationStart, disposalLines, disposalSplit, monthEnd, monthsToRun, splitAmount, type AssetMethod } from '@/lib/assets';
import {
  assetCategories,
  assetRows,
  assetSettings,
  depreciationPlan,
  purchasesToAdd,
  rows,
  type AssetCategory,
  type AssetRow,
  type AssetSettings,
} from '@/lib/assets-db';
import { userMessageForError } from '@/lib/coreguard-errors';
import { assertModuleWrite } from '@/lib/module-access';
import { oncePerForm } from '@/lib/operation';
import { assertEligiblePaymentTender } from '@/lib/payment-tender';

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };
const round2 = (x: number) => Math.round(x * 100) / 100;
const fail = (error: unknown): { ok: false; error: string } => ({
  ok: false,
  error: error instanceof z.ZodError ? (error.issues[0]?.message ?? 'Check the form.') : userMessageForError(error, 'Could not save the asset.'),
});
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month.');
const key = z.string().min(16).max(80);

async function writer() {
  await assertPermission('assets.register.write', 'write');
  await assertModuleWrite('assets');
  return requireTenantContext();
}

function refresh() {
  revalidatePath('/assets');
}

async function accountByCode(tenantId: string, code: string) {
  const [a] = await db()
    .select({ id: accounts.id, code: accounts.code, name: accounts.name, type: accounts.type, isActive: accounts.isActive })
    .from(accounts)
    .where(and(eq(accounts.tenantId, tenantId), eq(accounts.code, code), isNull(accounts.voidedAt)))
    .limit(1);
  if (!a) throw new Error(`Account ${code} not found.`);
  return a;
}

// ── Reads ──

export async function getAssetSetup(): Promise<{
  settings: AssetSettings;
  categories: AssetCategory[];
  accounts: { code: string; name: string; type: string }[];
}> {
  await assertPermission('assets.register.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const chart = await db()
      .select({ code: accounts.code, name: accounts.name, type: accounts.type })
      .from(accounts)
      .where(and(eq(accounts.tenantId, user.tenantId), isNull(accounts.voidedAt), eq(accounts.isActive, '1')))
      .orderBy(accounts.code);
    return { settings: await assetSettings(user.tenantId), categories: await assetCategories(user.tenantId), accounts: chart };
  });
}

export async function listAssets(): Promise<{ assets: AssetRow[]; toAdd: Awaited<ReturnType<typeof purchasesToAdd>>; nextMonth: string | null }> {
  await assertPermission('assets.register.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const assets = await assetRows(user.tenantId);
    const due = assets
      .filter((a) => a.status === 'active')
      .flatMap((a) => monthsToRun(a.state, new Set(a.postedMonths), addMonths(new Date().toISOString().slice(0, 7), 0)).slice(0, 1))
      .sort();
    return { assets, toAdd: await purchasesToAdd(user.tenantId), nextMonth: due[0] ?? null };
  });
}

export async function getAsset(id: string) {
  await assertPermission('assets.register.read', 'read');
  const user = await requireTenantContext();
  if (!z.string().uuid().safeParse(id).success) return null;
  return withTenantContext(user.tenantId, async () => {
    const [asset] = await assetRows(user.tenantId, { id });
    if (!asset) return null;
    const lines = await rows<{ month: string; amount: string; transaction_id: string }>(sql`
      SELECT l.month, l.amount::text, r.transaction_id FROM asset_depreciation_lines l JOIN asset_depreciation_runs r ON r.id = l.run_id
       WHERE l.asset_id = ${id}::uuid ORDER BY l.month`);
    const disposals = await rows<Record<string, unknown>>(sql`
      SELECT disposed_on, kind, units, cost_removed::text, accumulated_removed::text, proceeds::text, gain::text, transaction_id, reason
        FROM asset_disposals WHERE asset_id = ${id}::uuid ORDER BY created_at`);
    // The next twelve months as they would post, for the schedule.
    const schedule: { month: string; amount: number; bookValue: number }[] = [];
    if (asset.status === 'active') {
      let state = asset.state;
      const due = monthsToRun(state, new Set(asset.postedMonths), addMonths(asset.postedMonths.at(-1) ?? asset.state.startMonth, 240));
      for (const m of due.slice(0, 12)) {
        const amount = depreciationFor(state, m);
        state = { ...state, depreciated: round2(state.depreciated + amount) };
        schedule.push({ month: m, amount, bookValue: assetNow(state).bookValue });
      }
    }
    return {
      asset,
      lines: lines.map((l) => ({ month: l.month, amount: Number(l.amount), transactionId: l.transaction_id })),
      disposals: disposals.map((d) => ({
        date: String(d.disposed_on),
        kind: String(d.kind),
        units: Number(d.units),
        cost: Number(d.cost_removed),
        accumulated: Number(d.accumulated_removed),
        proceeds: Number(d.proceeds),
        gain: Number(d.gain),
        transactionId: String(d.transaction_id),
        reason: d.reason ? String(d.reason) : null,
      })),
      schedule,
    };
  });
}

/** Every disposal of the company, newest first. */
export async function listDisposals(): Promise<
  { id: string; assetId: string; tag: string; name: string; date: string; kind: string; units: number; cost: number; accumulated: number; proceeds: number; gain: number; reason: string | null }[]
> {
  await assertPermission('assets.register.read', 'read');
  const user = await requireTenantContext();
  return withTenantContext(user.tenantId, async () => {
    const found = await db().execute(sql`
      SELECT d.id, d.asset_id, a.tag, a.name, d.disposed_on::text AS disposed_on, d.kind, d.units, d.cost_removed::text AS cost, d.accumulated_removed::text AS accumulated,
             d.proceeds::text AS proceeds, d.gain::text AS gain, d.reason
        FROM asset_disposals d JOIN assets a ON a.id = d.asset_id
       WHERE d.tenant_id = ${user.tenantId}::uuid
       ORDER BY d.disposed_on DESC, d.created_at DESC
       LIMIT 1000`);
    return (found as unknown as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      assetId: String(r.asset_id),
      tag: String(r.tag),
      name: String(r.name),
      date: String(r.disposed_on).slice(0, 10),
      kind: String(r.kind),
      units: Number(r.units),
      cost: Number(r.cost),
      accumulated: Number(r.accumulated),
      proceeds: Number(r.proceeds),
      gain: Number(r.gain),
      reason: r.reason ? String(r.reason) : null,
    }));
  });
}

export async function previewDepreciation(forMonth: string): Promise<Result<{ month: string; total: number; lines: { tag: string; name: string; category: string; amount: number }[]; earlier: string | null }>> {
  try {
    await assertPermission('assets.register.read', 'read');
    const m = month.parse(forMonth);
    const user = await requireTenantContext();
    return await withTenantContext(user.tenantId, async () => {
      const plan = depreciationPlan(await assetRows(user.tenantId), m);
      return {
        ok: true as const,
        month: m,
        total: round2(plan.lines.reduce((s, l) => s + l.amount, 0)),
        lines: plan.lines.map((l) => ({ tag: l.asset.tag, name: l.asset.name, category: l.asset.category, amount: l.amount })),
        earlier: plan.earlier?.month ?? null,
      };
    });
  } catch (e) {
    return fail(e);
  }
}

// ── Settings and categories ──

const settingsSchema = z.object({
  depreciationStart: z.enum(['next_month', 'same_month']),
  tagPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,10}$/, 'Use 1 to 10 letters or digits for the tag prefix.'),
});

export async function saveAssetSettings(input: z.input<typeof settingsSchema>): Promise<Result<object>> {
  try {
    const user = await writer();
    const s = settingsSchema.parse(input);
    await withTenantContext(user.tenantId, () =>
      db().execute(sql`
        INSERT INTO asset_settings(tenant_id, depreciation_start, tag_prefix) VALUES (${user.tenantId}::uuid, ${s.depreciationStart}, ${s.tagPrefix})
        ON CONFLICT (tenant_id) DO UPDATE SET depreciation_start = EXCLUDED.depreciation_start, tag_prefix = EXCLUDED.tag_prefix, updated_at = now()`),
    );
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const categorySchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1, 'Enter a name.').max(80),
    kind: z.enum(['equipment', 'vehicle', 'building', 'land', 'software', 'intangible']),
    method: z.enum(['straight_line', 'reducing_balance', 'none']),
    lifeMonths: z.number().int().min(1, 'The useful life is at least 1 month.').max(1200).optional(),
    ratePercent: z.number().gt(0, 'Enter the yearly rate.').max(100).optional(),
    costAccountCode: z.string().min(1, 'Choose the cost account.'),
    accumulatedAccountCode: z.string().optional(),
    expenseAccountCode: z.string().optional(),
    disposalAccountCode: z.string().min(1, 'Choose the account for gains and losses on disposal.'),
  })
  .superRefine((c, ctx) => {
    if (c.method === 'straight_line' && !c.lifeMonths) ctx.addIssue({ code: 'custom', message: 'Enter the useful life in months.', path: ['lifeMonths'] });
    if (c.method === 'reducing_balance' && !c.ratePercent) ctx.addIssue({ code: 'custom', message: 'Enter the yearly rate.', path: ['ratePercent'] });
    if (c.method !== 'none' && (!c.accumulatedAccountCode || !c.expenseAccountCode))
      ctx.addIssue({ code: 'custom', message: 'Choose the accumulated depreciation and depreciation expense accounts.', path: ['accumulatedAccountCode'] });
  });

export async function saveAssetCategory(input: z.input<typeof categorySchema>): Promise<Result<{ id: string }>> {
  try {
    const user = await writer();
    const c = categorySchema.parse(input);
    return await withTenantContext(user.tenantId, async () => {
      const cost = await accountByCode(user.tenantId, c.costAccountCode);
      if (cost.type !== 'asset') throw new Error(`Account ${cost.code} is not an asset account; choose where the cost of these assets is kept.`);
      const acc = c.method === 'none' ? null : await accountByCode(user.tenantId, c.accumulatedAccountCode!);
      const exp = c.method === 'none' ? null : await accountByCode(user.tenantId, c.expenseAccountCode!);
      if (acc && (acc.type !== 'asset' || acc.id === cost.id)) throw new Error('Choose an accumulated depreciation account: an asset account other than the cost account.');
      if (exp && exp.type !== 'expense') throw new Error(`Account ${exp.code} is not an expense account.`);
      const dis = await accountByCode(user.tenantId, c.disposalAccountCode);
      if (!['expense', 'revenue', 'income'].includes(dis.type)) throw new Error(`Account ${dis.code} is not an income or expense account.`);
      const rate = c.method === 'reducing_balance' ? Math.round(c.ratePercent! * 100) : null;
      const life = c.method === 'none' ? null : (c.lifeMonths ?? null);
      if (c.id) {
        const before = (await assetCategories(user.tenantId)).find((x) => x.id === c.id);
        if (!before) throw new Error('Category not found.');
        // The register and the books agree per account (CG-F01, CG-F02): a category with assets keeps them.
        if (before.assets > 0 && (before.cost.id !== cost.id || (before.accumulated?.id ?? null) !== (acc?.id ?? null)))
          throw new Error('A category with assets keeps its cost and accumulated depreciation accounts.');
        await db().execute(sql`
          UPDATE asset_categories SET name = ${c.name}, kind = ${c.kind}, method = ${c.method}, life_months = ${life}, rate_bp = ${rate},
                 cost_account_id = ${cost.id}::uuid, accumulated_account_id = ${acc?.id ?? null}::uuid, expense_account_id = ${exp?.id ?? null}::uuid,
                 disposal_account_id = ${dis.id}::uuid, updated_at = now()
           WHERE id = ${c.id}::uuid AND tenant_id = ${user.tenantId}::uuid`);
        refresh();
        return { ok: true as const, id: c.id };
      }
      const [made] = await rows(sql`
        INSERT INTO asset_categories(tenant_id, name, kind, method, life_months, rate_bp, cost_account_id, accumulated_account_id, expense_account_id, disposal_account_id)
        VALUES (${user.tenantId}::uuid, ${c.name}, ${c.kind}, ${c.method}, ${life}, ${rate}, ${cost.id}::uuid, ${acc?.id ?? null}::uuid, ${exp?.id ?? null}::uuid, ${dis.id}::uuid)
        RETURNING id`);
      refresh();
      return { ok: true as const, id: String(made!.id) };
    });
  } catch (e) {
    if (String((e as Error)?.message ?? '').includes('asset_categories_name_uq')) return { ok: false, error: 'A category with this name already exists.' };
    return fail(e);
  }
}

/**
 * "Start with the usual categories": creates the fixed asset accounts the chart lacks (reusing any of the same name)
 * and three straight-line categories. Nothing is posted.
 */
export async function setUpStandardCategories(): Promise<Result<{ categories: number; accounts: string[] }>> {
  try {
    const user = await writer();
    return await withTenantContext(user.tenantId, async () => {
      const chart = await db()
        .select({ code: accounts.code, name: accounts.name, type: accounts.type, voidedAt: accounts.voidedAt })
        .from(accounts)
        .where(eq(accounts.tenantId, user.tenantId));
      const live = chart.filter((a) => !a.voidedAt);
      const have = (await assetCategories(user.tenantId)).map((c) => c.name);
      // Every code is taken while it exists, voided or not (codes are unique per company).
      const plan = planStandardAssetSetup([...live, ...chart.filter((a) => a.voidedAt).map((a) => ({ ...a, name: '', type: 'voided' }))], have);
      if (plan.categories.length === 0) return { ok: true as const, categories: 0, accounts: [] };
      const { classifiedSeedValues } = await import('@bookone/accounting');
      for (const a of plan.create) {
        const v = classifiedSeedValues(a);
        await db()
          .insert(accounts)
          .values({
            tenantId: user.tenantId,
            code: v.code,
            name: v.name,
            type: v.type,
            normalSide: v.normalSide,
            subtype: v.subtype,
            purpose: v.purpose,
            isContra: v.isContra,
            cashFlowClass: v.cashFlowClass,
            liquidity: v.liquidity,
            reconcilable: v.reconcilable,
            controlRole: v.controlRole,
          } as never);
      }
      for (const c of plan.categories) {
        const [cost, acc, exp, dis] = await Promise.all([c.cost, c.accumulated, c.expense, c.disposal].map((code) => accountByCode(user.tenantId, code)));
        await db().execute(sql`
          INSERT INTO asset_categories(tenant_id, name, kind, method, life_months, cost_account_id, accumulated_account_id, expense_account_id, disposal_account_id)
          VALUES (${user.tenantId}::uuid, ${c.name}, ${c.kind}, 'straight_line', ${c.lifeMonths}, ${cost!.id}::uuid, ${acc!.id}::uuid, ${exp!.id}::uuid, ${dis!.id}::uuid)`);
      }
      refresh();
      revalidatePath('/accounts');
      return { ok: true as const, categories: plan.categories.length, accounts: plan.create.map((a) => `${a.code} ${a.name}`) };
    });
  } catch (e) {
    return fail(e);
  }
}

// ── Adding assets ──

const assetFields = {
  categoryId: z.string().uuid('Choose a category.'),
  name: z.string().trim().min(1, 'Enter a name.').max(160),
  quantity: z.number().int().min(1).max(1_000_000).default(1),
  /** Separate assets, one tag each; cost, residual and depreciation to date are totals shared between them. */
  copies: z.number().int().min(1).max(200).default(1),
  cost: z.number().positive('Enter the cost.'),
  residual: z.number().min(0).default(0),
  lifeMonths: z.number().int().min(1).max(1200).optional(),
  serialNumber: z.string().trim().max(80).optional(),
  note: z.string().trim().max(500).optional(),
  operationKey: key,
};

async function nextTag(tenantId: string, prefix: string): Promise<string> {
  await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`asset-tag:${tenantId}`}))`);
  const [r] = await rows(sql`
    SELECT COALESCE(MAX(substring(tag FROM '([0-9]+)$')::int), 0) AS n FROM assets WHERE tenant_id = ${tenantId}::uuid AND tag LIKE ${`${prefix}-%`}`);
  return assetTag(prefix, Number(r?.n ?? 0) + 1);
}

async function insertAsset(
  tenantId: string,
  userId: string,
  q: {
    category: AssetCategory;
    name: string;
    quantity: number;
    acquiredOn: string;
    startMonth: string;
    cost: number;
    residual: number;
    lifeMonths: number | null;
    source: 'purchase' | 'opening' | 'in_books';
    sourceTransactionId: string | null;
    sourceDocumentId: string | null;
    openingAccumulated: number;
    depreciatedThrough: string | null;
    serialNumber?: string;
    note?: string;
    /** The brand its cost was posted under (phase B); null for no brand. */
    brandId?: string | null;
  },
) {
  const settings = await assetSettings(tenantId);
  const tag = await nextTag(tenantId, settings.tagPrefix);
  const method: AssetMethod = q.category.method;
  const life = method === 'none' ? null : (q.lifeMonths ?? q.category.lifeMonths);
  if (method === 'straight_line' && !life) throw new Error('Enter the useful life in months.');
  if (q.residual >= q.cost) throw new Error('The residual value is less than the cost.');
  const [made] = await rows(sql`
    INSERT INTO assets(tenant_id, tag, name, category_id, quantity, acquired_on, start_month, cost, residual, life_months, method, rate_bp, source,
                       source_transaction_id, source_document_id, opening_accumulated, depreciated_through, serial_number, note, created_by, brand_id)
    VALUES (${tenantId}::uuid, ${tag}, ${q.name}, ${q.category.id}::uuid, ${q.quantity}, ${q.acquiredOn}, ${q.startMonth}, ${q.cost.toFixed(2)},
            ${q.residual.toFixed(2)}, ${life}, ${method}, ${q.category.rateBp}, ${q.source}, ${q.sourceTransactionId}::uuid, ${q.sourceDocumentId}::uuid,
            ${q.openingAccumulated.toFixed(2)}, ${q.depreciatedThrough}, ${q.serialNumber || null}, ${q.note || null}, ${userId}::uuid, ${q.brandId ?? null}::uuid)
    RETURNING id`);
  return { id: String(made!.id), tag };
}

async function categoryOf(tenantId: string, id: string) {
  const c = (await assetCategories(tenantId)).find((x) => x.id === id);
  if (!c) throw new Error('Choose a category.');
  return c;
}

/** Each of `copies` separate assets gets an even share of the totals, to the cent. */
function copyShares(copies: number, cost: number, residual: number, accumulated: number) {
  if (Math.round(cost * 100) < copies) throw new Error(`The cost is too small to share between ${copies} assets.`);
  const costs = splitAmount(cost, copies);
  const residuals = splitAmount(residual, copies);
  const accs = splitAmount(accumulated, copies);
  return costs.map((c, i) => ({ cost: c, residual: residuals[i]!, accumulated: accs[i]! }));
}

const fromPurchaseSchema = z.object({ ...assetFields, transactionId: z.string().uuid() });

/** An asset bought on a bill or cash purchase that put its cost on the category's cost account. Nothing is posted again. */
export async function addAssetFromPurchase(input: z.input<typeof fromPurchaseSchema>): Promise<Result<{ id: string; tag: string; tags: string[] }>> {
  try {
    const user = await writer();
    const p = fromPurchaseSchema.parse(input);
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: p.operationKey, kind: 'asset_add', request: { ...p, operationKey: undefined } }, async () => {
        await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`asset-source:${p.transactionId}`}))`);
        const category = await categoryOf(user.tenantId, p.categoryId);
        const source = (await purchasesToAdd(user.tenantId)).find((x) => x.transactionId === p.transactionId && x.accountId === category.cost.id);
        if (!source) throw new Error(`This purchase has nothing left on ${category.cost.code} ${category.cost.name} to add to the register.`);
        if (round2(p.cost) > source.left) throw new Error(`Only ${source.left.toFixed(2)} of this purchase is left to add on ${category.cost.code}.`);
        const settings = await assetSettings(user.tenantId);
        const shares = copyShares(p.copies, p.cost, p.residual, 0);
        // The asset belongs to the brand its cost was posted under, so the register and each brand's books agree (CG-F09).
        const [posted] = await rows<{ brand_id: string | null }>(sql`
          SELECT jl.brand_id FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id
           WHERE je.transaction_id = ${p.transactionId}::uuid AND jl.account_id = ${category.cost.id}::uuid AND jl.side = 'debit' AND jl.voided_at IS NULL
           ORDER BY jl.amount DESC LIMIT 1`);
        const made = [];
        for (const share of shares) {
          made.push(
            await insertAsset(user.tenantId, user.id, {
              category,
              name: p.name,
              quantity: p.quantity,
              acquiredOn: source.date,
              startMonth: depreciationStart(source.date, settings.depreciationStart),
              cost: share.cost,
              residual: share.residual,
              lifeMonths: p.lifeMonths ?? null,
              source: 'purchase',
              sourceTransactionId: p.transactionId,
              sourceDocumentId: source.documentId,
              openingAccumulated: 0,
              depreciatedThrough: null,
              serialNumber: p.copies === 1 ? p.serialNumber : undefined,
              note: p.note,
              brandId: posted?.brand_id ?? null,
            }),
          );
        }
        refresh();
        return { ok: true as const, ...made[0]!, tags: made.map((m) => m.tag) };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

const openingSchema = z.object({
  ...assetFields,
  acquiredOn: date,
  accumulated: z.number().min(0).default(0),
  /** Last month the accumulated depreciation covers. */
  depreciatedThrough: month.optional(),
  /** True: cost and depreciation are already in the books (opening balances); nothing is posted. */
  alreadyInBooks: z.boolean(),
  /** Date of the opening entry when BookOne posts it. */
  entryDate: date.optional(),
});

/** An asset the company owned before BookOne: registered only, or registered with its opening entry Dr cost / Cr accumulated / Cr equity. */
export async function addOpeningAsset(input: z.input<typeof openingSchema>): Promise<Result<{ id: string; tag: string; tags: string[] }>> {
  try {
    const user = await writer();
    const o = openingSchema.parse(input);
    if (o.accumulated > 0 && !o.depreciatedThrough) throw new Error('Choose the last month the depreciation to date covers.');
    if (round2(o.accumulated) > round2(o.cost - o.residual)) throw new Error('Depreciation to date is more than the cost less the residual value.');
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: o.operationKey, kind: 'asset_opening', request: { ...o, operationKey: undefined } }, async () => {
        const category = await categoryOf(user.tenantId, o.categoryId);
        const shares = copyShares(o.copies, o.cost, o.residual, o.accumulated);
        const settings = await assetSettings(user.tenantId);
        const startMonth = depreciationStart(o.acquiredOn, settings.depreciationStart);
        const through = o.depreciatedThrough && o.depreciatedThrough >= startMonth ? o.depreciatedThrough : null;
        if (o.accumulated > 0 && !category.accumulated) throw new Error('This category has no accumulated depreciation account.');
        let transactionId: string | null = null;
        if (!o.alreadyInBooks) {
          const entryDate = o.entryDate ?? o.acquiredOn;
          const [equity] = await rows(sql`
            SELECT id, code, name FROM accounts WHERE tenant_id = ${user.tenantId}::uuid AND voided_at IS NULL AND type = 'equity'
             ORDER BY (code = '3000') DESC, code LIMIT 1`);
          if (!equity) throw new Error('Add an equity account for opening balances first.');
          const memo = o.copies > 1 ? `Opening assets ${o.name} × ${o.copies}` : `Opening asset ${o.name}`;
          const net = round2(o.cost - o.accumulated);
          const posted = await postOperation({
            tenantId: user.tenantId,
            userId: user.id,
            operationKey: childKey(o.operationKey, 'entry'),
            kind: 'asset_opening',
            date: entryDate,
            transaction: {
              accountingType: 'adjustment',
              direction: 'move_money',
              party: 'Opening balance',
              description: memo,
              paymentMethod: 'Other',
              paymentAccountId: category.cost.id,
              categoryCode: category.cost.code,
              categoryName: category.cost.name,
              categoryConfidence: '1.00',
              categorySource: 'assets',
            },
            memo,
            lines: [
              { accountId: category.cost.id, side: 'debit', amount: round2(o.cost).toFixed(2), memo },
              ...(o.accumulated > 0 ? [{ accountId: category.accumulated!.id, side: 'credit' as const, amount: round2(o.accumulated).toFixed(2), memo }] : []),
              ...(net > 0 ? [{ accountId: String(equity.id), side: 'credit' as const, amount: net.toFixed(2), memo }] : []),
            ],
            audit: { action: 'CREATE', tableName: 'assets', newValues: { name: o.name, cost: o.cost, accumulated: o.accumulated }, notes: memo },
          });
          transactionId = posted.transactionId;
        }
        const made = [];
        for (const share of shares) {
          made.push(
            await insertAsset(user.tenantId, user.id, {
              category,
              name: o.name,
              quantity: o.quantity,
              acquiredOn: o.acquiredOn,
              startMonth,
              cost: share.cost,
              residual: share.residual,
              lifeMonths: o.lifeMonths ?? null,
              source: o.alreadyInBooks ? 'in_books' : 'opening',
              sourceTransactionId: transactionId,
              sourceDocumentId: null,
              openingAccumulated: share.accumulated,
              depreciatedThrough: through,
              serialNumber: o.copies === 1 ? o.serialNumber : undefined,
              note: o.note,
            }),
          );
        }
        refresh();
        return { ok: true as const, ...made[0]!, tags: made.map((m) => m.tag) };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

const detailsSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1, 'Enter a name.').max(160),
  serialNumber: z.string().trim().max(80).optional(),
  note: z.string().trim().max(500).optional(),
});

/** Name, serial number and note can always change; the money facts cannot (G17). */
export async function saveAssetDetails(input: z.input<typeof detailsSchema>): Promise<Result<object>> {
  try {
    const user = await writer();
    const d = detailsSchema.parse(input);
    await withTenantContext(user.tenantId, () =>
      db().execute(sql`
        UPDATE assets SET name = ${d.name}, serial_number = ${d.serialNumber || null}, note = ${d.note || null}, updated_at = now()
         WHERE id = ${d.id}::uuid AND tenant_id = ${user.tenantId}::uuid`),
    );
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Take an asset added by mistake off the register: only one bought on a purchase or already in the books, with no depreciation or disposal. */
export async function removeAsset(id: string): Promise<Result<object>> {
  try {
    const user = await writer();
    const assetId = z.string().uuid().parse(id);
    return await withTenantContext(user.tenantId, async () => {
      const [a] = await assetRows(user.tenantId, { id: assetId });
      if (!a) throw new Error('Asset not found.');
      if (a.hasHistory) throw new Error('This asset has depreciation or a disposal; dispose of it instead.');
      if (a.source === 'opening') throw new Error('This asset posted an opening entry; dispose of it as written off instead.');
      const [moved] = await rows(sql`SELECT 1 FROM asset_events WHERE asset_id = ${assetId}::uuid AND transaction_id IS NOT NULL LIMIT 1`);
      if (moved) throw new Error('This asset was moved between brands, which posted an entry; dispose of it instead.');
      await db().execute(sql`DELETE FROM assets WHERE id = ${assetId}::uuid AND tenant_id = ${user.tenantId}::uuid`);
      refresh();
      return { ok: true as const };
    });
  } catch (e) {
    return fail(e);
  }
}

// ── Month end ──

const runSchema = z.object({ month, operationKey: key });

/** One entry for the month: Dr depreciation expense / Cr accumulated depreciation per category account, one line per asset in the register. */
export async function runDepreciation(input: z.input<typeof runSchema>): Promise<Result<{ transactionId: string; total: number; assets: number }>> {
  try {
    const user = await writer();
    const r = runSchema.parse(input);
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: r.operationKey, kind: 'asset_depreciation', request: { month: r.month } }, async () => {
        await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`asset-run:${user.tenantId}`}))`);
        const plan = depreciationPlan(await assetRows(user.tenantId), r.month);
        if (plan.earlier) throw new Error(`Run depreciation for ${plan.earlier.month} first (asset ${plan.earlier.tag}); months are posted in order.`);
        if (!plan.lines.length) throw new Error(`Nothing to depreciate for ${r.month}.`);
        const categories = new Map((await assetCategories(user.tenantId)).map((c) => [c.id, c]));
        // Moves between brands in this month: the month's charge stays with the brand the asset began it in (phase B).
        const moves = await rows<{ asset_id: string; from_brand_id: string | null; to_brand_id: string | null }>(sql`
          SELECT asset_id, from_brand_id, to_brand_id FROM asset_events
           WHERE tenant_id = ${user.tenantId}::uuid AND kind = 'moved' AND from_brand_id IS DISTINCT FROM to_brand_id AND substr(happened_on, 1, 7) = ${r.month}
           ORDER BY happened_on, created_at`);
        const debits = new Map<string, { account: string; brandId: string | null; amount: number }>();
        const credits = new Map<string, { account: string; brandId: string | null; amount: number }>();
        const add = (to: typeof debits, account: string, brandId: string | null, amount: number) => {
          const k = `${account}:${brandId ?? ''}`;
          const g = to.get(k) ?? { account, brandId, amount: 0 };
          g.amount = round2(g.amount + amount);
          to.set(k, g);
        };
        for (const l of plan.lines) {
          const c = categories.get(l.asset.categoryId);
          if (!c?.expense || !c.accumulated) throw new Error(`Category ${l.asset.category} has no depreciation accounts.`);
          const brands = depreciationBrands(
            l.asset.brandId,
            moves.filter((m) => m.asset_id === l.asset.id).map((m) => ({ from: m.from_brand_id, to: m.to_brand_id })),
          );
          add(debits, c.expense.id, brands.expense, l.amount);
          add(credits, c.accumulated.id, brands.accumulated, l.amount);
        }
        const total = round2(plan.lines.reduce((s, l) => s + l.amount, 0));
        const memo = `Depreciation ${r.month}`;
        const first = { accumulated: [...credits.values()][0]!.account };
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(r.operationKey, 'entry'),
          kind: 'asset_depreciation',
          date: monthEnd(r.month),
          transaction: {
            accountingType: 'adjustment',
            direction: 'move_money',
            party: 'Fixed assets',
            description: memo,
            paymentMethod: 'Other',
            paymentAccountId: first.accumulated,
            categorySource: 'assets',
          },
          memo,
          lines: [
            ...[...debits.values()].map((g) => ({ accountId: g.account, side: 'debit' as const, amount: g.amount.toFixed(2), memo, brandId: g.brandId ?? undefined })),
            ...[...credits.values()].map((g) => ({ accountId: g.account, side: 'credit' as const, amount: g.amount.toFixed(2), memo, brandId: g.brandId ?? undefined })),
          ],
          audit: { action: 'CREATE', tableName: 'asset_depreciation_runs', newValues: { month: r.month, total, assets: plan.lines.length }, notes: memo },
        });
        const [run] = await rows(sql`
          INSERT INTO asset_depreciation_runs(tenant_id, month, transaction_id, amount, created_by)
          VALUES (${user.tenantId}::uuid, ${r.month}, ${posted.transactionId}::uuid, ${total.toFixed(2)}, ${user.id}::uuid) RETURNING id`);
        for (const l of plan.lines) {
          await db().execute(sql`
            INSERT INTO asset_depreciation_lines(tenant_id, run_id, asset_id, month, amount)
            VALUES (${user.tenantId}::uuid, ${String(run!.id)}::uuid, ${l.asset.id}::uuid, ${r.month}, ${l.amount.toFixed(2)})`);
        }
        refresh();
        return { ok: true as const, transactionId: posted.transactionId, total, assets: plan.lines.length };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}

// ── Disposal ──

const disposeSchema = z.object({
  assetId: z.string().uuid(),
  kind: z.enum(['sale', 'scrap', 'loss', 'donation', 'write_off']),
  units: z.number().int().min(1),
  date,
  proceeds: z.number().min(0).default(0),
  proceedsAccountCode: z.string().optional(),
  reason: z.string().trim().max(300).optional(),
  operationKey: key,
});

/** Sale, scrap, loss, donation or write-off of some or all units; posts the gain or loss (design section 6). */
export async function disposeAsset(input: z.input<typeof disposeSchema>): Promise<Result<{ transactionId: string; gain: number }>> {
  try {
    const user = await writer();
    const d = disposeSchema.parse(input);
    if (d.kind !== 'sale' && d.proceeds > 0) throw new Error('Only a sale brings in money; choose Sold.');
    if (d.kind === 'sale' && !(d.proceeds > 0)) throw new Error('Enter the amount the asset was sold for.');
    return await withTenantContext(user.tenantId, () =>
      oncePerForm({ tenantId: user.tenantId, operationKey: d.operationKey, kind: 'asset_disposal', request: { ...d, operationKey: undefined } }, async () => {
        await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`asset-run:${user.tenantId}`}))`);
        const [a] = await assetRows(user.tenantId, { id: d.assetId });
        if (!a) throw new Error('Asset not found.');
        if (a.status !== 'active') throw new Error(`Asset ${a.tag} was already disposed on ${a.disposedOn}.`);
        if (d.date < a.acquiredOn) throw new Error(`Asset ${a.tag} was acquired on ${a.acquiredOn}; it leaves on or after that day.`);
        const disposalMonth = d.date.slice(0, 7);
        const later = a.postedMonths.find((m) => m > disposalMonth);
        if (later) throw new Error(`Depreciation for ${later} is already posted for ${a.tag}; it leaves in ${later} or later.`);
        const missing = monthsToRun(a.state, new Set(a.postedMonths), addMonths(disposalMonth, -1));
        if (missing.length) throw new Error(`Run depreciation for ${missing[0]} first, so the asset leaves at its book value.`);
        const category = await categoryOf(user.tenantId, a.categoryId);
        const split = disposalSplit(a.state, d.units);
        const proceedsAccount = d.kind === 'sale' ? await accountByCode(user.tenantId, d.proceedsAccountCode ?? '') : null;
        if (proceedsAccount) assertEligiblePaymentTender(proceedsAccount);
        const lines = disposalLines(
          { cost: split.cost, accumulated: split.accumulated, proceeds: round2(d.proceeds) },
          { cost: category.cost.id, accumulated: category.accumulated?.id ?? null, disposal: category.disposal.id, proceeds: proceedsAccount?.id ?? null },
        );
        const gain = round2(d.proceeds - (split.cost - split.accumulated));
        const words = { sale: 'Sold', scrap: 'Scrapped', loss: 'Lost', donation: 'Given away', write_off: 'Written off' }[d.kind];
        const memo = `${words}: ${a.tag} ${a.name}${d.units < a.now.units ? ` (${d.units} of ${a.now.units})` : ''}`.slice(0, 200);
        const posted = await postOperation({
          tenantId: user.tenantId,
          userId: user.id,
          operationKey: childKey(d.operationKey, 'entry'),
          kind: 'asset_disposal',
          date: d.date,
          transaction: {
            accountingType: 'adjustment',
            direction: proceedsAccount ? 'money_in' : 'move_money',
            party: 'Fixed assets',
            description: memo,
            paymentMethod: proceedsAccount ? (proceedsAccount.code === '1000' ? 'Cash' : 'Bank') : 'Other',
            paymentAccountId: proceedsAccount?.id ?? category.cost.id,
            categoryCode: category.cost.code,
            categoryName: category.cost.name,
            categorySource: 'assets',
            notes: d.reason,
          },
          memo,
          // The whole entry is in the brand the asset is in (phase B), where its cost and depreciation now sit.
          lines: lines.map((l) => ({ accountId: l.account, side: l.side, amount: l.amount.toFixed(2), memo, brandId: a.brandId ?? undefined })),
          audit: { action: 'CREATE', tableName: 'asset_disposals', newValues: { asset: a.tag, kind: d.kind, units: d.units, gain }, notes: memo },
        });
        await db().execute(sql`
          INSERT INTO asset_disposals(tenant_id, asset_id, disposed_on, kind, units, cost_removed, accumulated_removed, proceeds, proceeds_account_id, gain,
                                      transaction_id, reason, created_by)
          VALUES (${user.tenantId}::uuid, ${a.id}::uuid, ${d.date}, ${d.kind}, ${d.units}, ${split.cost.toFixed(2)}, ${split.accumulated.toFixed(2)},
                  ${round2(d.proceeds).toFixed(2)}, ${proceedsAccount?.id ?? null}::uuid, ${gain.toFixed(2)}, ${posted.transactionId}::uuid,
                  ${d.reason || null}, ${user.id}::uuid)`);
        if (d.units === a.now.units) {
          await db().execute(sql`UPDATE assets SET status = 'disposed', disposed_on = ${d.date}, updated_at = now() WHERE id = ${a.id}::uuid`);
        }
        refresh();
        return { ok: true as const, transactionId: posted.transactionId, gain };
      }),
    );
  } catch (e) {
    return fail(e);
  }
}
