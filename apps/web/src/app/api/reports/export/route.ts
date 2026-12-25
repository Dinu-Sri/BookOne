import * as XLSX from 'xlsx';
import type { Statement } from '@bookone/accounting';
import { getFinancialStatements, type FinancialStatementsPack } from '@/app/actions/financial-statements';
import { getProfitSplit, getReportParts, type ProfitSplit } from '@/app/actions/profit-parts';
import { PART_WORDS, filterWords, isFiltered, partFilter, splitBy } from '@/lib/report-parts';

export const dynamic = 'force-dynamic';

const NUM = '#,##0.00;(#,##0.00);"-"';

function longDate(iso: string | null) {
  if (!iso) return '';
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function sheetFor(s: Statement, company: string, sub: string, cur: string, cmp: string | null, standard: string) {
  const rows: (string | number | null)[][] = [[company], [s.title], [sub], [], ['', cur, ...(cmp ? [cmp] : [])], ['', 'LKR', ...(cmp ? ['LKR'] : [])]];
  for (const l of s.lines) {
    if (l.kind === 'heading') rows.push([l.label]);
    else rows.push([`${l.level ? '   ' : ''}${l.label}`, l.amount, ...(cmp ? [l.compare ?? 0] : [])]);
  }
  rows.push([], [`Presented in the format of ${standard}. Prepared from BookOne. Review by a qualified accountant before approval.`]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 58 }, { wch: 18 }, { wch: 18 }];
  for (let r = 6; r < rows.length; r += 1) {
    for (const c of [1, 2]) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && typeof cell.v === 'number') cell.z = NUM;
    }
  }
  return ws;
}

/** SLFRS 18's first year: last year in both layouts, and the accounts that changed line. */
function restatedSheet(r: NonNullable<FinancialStatementsPack['restated']>, company: string, year: string) {
  const rows: (string | number)[][] = [[company], ['Restated comparative figures'], [year], [], ['LKAS 1', 'LKR', '', 'SLFRS 18', 'LKR']];
  for (let i = 0; i < Math.max(r.before.lines.length, r.after.lines.length); i += 1) {
    const [a, b] = [r.before.lines[i], r.after.lines[i]];
    rows.push([a?.label ?? '', a?.amount ?? '', '', b?.label ?? '', b?.amount ?? '']);
  }
  rows.push([], ['Account', 'Adds to profit', '', 'From', 'To'], ...r.changes.map((c) => [`${c.code} ${c.name}`, c.amount, '', c.from, c.to]));
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 44 }, { wch: 18 }, { wch: 3 }, { wch: 44 }, { wch: 32 }];
  for (const [address, cell] of Object.entries(ws)) if (!address.startsWith('!') && typeof cell.v === 'number') cell.z = NUM;
  return ws;
}

function splitSheet(s: ProfitSplit, company: string, title: string, sub: string) {
  const rows: (string | number)[][] = [[company], [title], [sub], [], ['', ...s.columns.map((c) => c.label), 'Total']];
  for (const l of s.lines) {
    rows.push([l.label, ...l.amounts, l.total]);
    if (l.kind === 'line') for (const a of l.accounts ?? []) rows.push([`   ${/^\d/.test(a.code) ? `${a.code} ` : ''}${a.name}`, ...a.amounts, a.total]);
  }
  for (const c of s.checks.filter((x) => !x.ok)) rows.push([], [`Check: ${c.label}`, c.difference]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 48 }, ...s.columns.map(() => ({ wch: 18 })), { wch: 18 }];
  for (const [address, cell] of Object.entries(ws)) if (!address.startsWith('!') && typeof cell.v === 'number') cell.z = NUM;
  return ws;
}

/** Excel workbook of the four statements (and the accounts behind each line) for a period. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = Object.fromEntries(url.searchParams);
  const filter = partFilter(q);
  let pack;
  let parts;
  try {
    [pack, parts] = await Promise.all([
      getFinancialStatements(q.period ?? 'this_fy', !q.by && isFiltered(filter) ? filter : undefined),
      q.by ? getReportParts() : Promise.resolve(null),
    ]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Not allowed';
    return new Response(msg, { status: /permission/i.test(msg) ? 403 : 401 });
  }
  const { from, to } = pack.period;
  const forPeriod = from && to ? `For the period ${longDate(from)} to ${longDate(to)}` : 'For all time';
  const cur = pack.period.label || 'This period';
  const cmp = pack.compare ? `${longDate(pack.compare.from)} – ${longDate(pack.compare.to)}` : null;
  const wb = XLSX.utils.book_new();
  if (parts) {
    // The side-by-side report comes first; the company's statements follow.
    const by = splitBy(q.by, parts.options);
    const only = { ...filter, [by]: null };
    const split = await getProfitSplit({ period: q.period ?? 'this_fy', by, filter: only, rolledUp: q.subs !== 'own' });
    const words = filterWords(only, parts.options);
    XLSX.utils.book_append_sheet(wb, splitSheet(split, pack.company.name, `Profit or loss ${PART_WORDS[by].tab.toLowerCase()}`, words ? `Only ${words}. ${forPeriod}` : forPeriod), PART_WORDS[by].tab);
  }
  XLSX.utils.book_append_sheet(wb, sheetFor(pack.profitOrLoss, pack.company.name, pack.onlyFor ? `Only ${pack.onlyFor}. ${forPeriod}` : forPeriod, cur, cmp, pack.standard.short), 'Profit or loss');
  XLSX.utils.book_append_sheet(
    wb,
    sheetFor(pack.financialPosition, pack.company.name, `As at ${longDate(to) || 'today'}`, to ? longDate(to) : 'Today', pack.compare ? longDate(pack.compare.to) : null, pack.standard.short),
    'Financial position',
  );
  XLSX.utils.book_append_sheet(wb, sheetFor(pack.changesInEquity, pack.company.name, forPeriod, cur, null, pack.standard.short), 'Changes in equity');
  XLSX.utils.book_append_sheet(wb, sheetFor(pack.cashFlows, pack.company.name, forPeriod, cur, cmp, pack.standard.short), 'Cash flows');
  if (pack.restated && cmp && !pack.onlyFor) XLSX.utils.book_append_sheet(wb, restatedSheet(pack.restated, pack.company.name, cmp), 'Restated last year');

  const notes: (string | number | null)[][] = [[pack.company.name], ['Accounts behind each line'], [], ['Statement', 'Line', 'Account', cur, ...(cmp ? [cmp] : [])]];
  for (const s of [pack.profitOrLoss, pack.financialPosition, pack.cashFlows]) {
    for (const l of s.lines) {
      for (const a of l.accounts ?? []) {
        notes.push([s.title, l.label, `${/^\d/.test(a.code) ? `${a.code} ` : ''}${a.name}`, a.amount, ...(cmp ? [a.compare ?? 0] : [])]);
      }
    }
  }
  const wsNotes = XLSX.utils.aoa_to_sheet(notes);
  wsNotes['!cols'] = [{ wch: 36 }, { wch: 40 }, { wch: 40 }, { wch: 18 }, { wch: 18 }];
  for (let r = 4; r < notes.length; r += 1) {
    for (const c of [3, 4]) {
      const cell = wsNotes[XLSX.utils.encode_cell({ r, c })];
      if (cell && typeof cell.v === 'number') cell.z = NUM;
    }
  }
  XLSX.utils.book_append_sheet(wb, wsNotes, 'Notes');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const safe = `${pack.company.name}-${pack.period.label}`.replace(/[^\w.-]+/g, '-').slice(0, 60);
  return new Response(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="financial-statements-${safe}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
}
