#!/usr/bin/env node
// BookOne costing calculator (docs/pricing/PRICING_AND_COSTING.md).
// Reads docs/pricing/cost-model.json and works out fixed costs, what each customer costs and leaves, break-even and growth.
//   pnpm pricing:calc              print the tables
//   pnpm pricing:calc -- --write   also replace the generated section of PRICING_AND_COSTING.md
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const modelPath = join(root, 'docs', 'pricing', 'cost-model.json');
const docPath = join(root, 'docs', 'pricing', 'PRICING_AND_COSTING.md');
const m = JSON.parse(readFileSync(modelPath, 'utf8'));

const fx = m.fx.lkrPerUsd;
const toLkr = (amount, currency) => (currency === 'USD' ? amount * fx : amount);
const perMonth = (amount, period) => (period === 'year' ? amount / 12 : amount);
const lkr = (n) => `${Math.round(n).toLocaleString('en-US')}`;
const pct = (n) => `${(n * 100).toFixed(1)}%`;
// Columns named in `text` stay left-aligned; the rest are numbers, right-aligned.
const table = (head, rows, text = [0]) =>
  [`| ${head.join(' | ')} |`, `|${head.map((h, i) => (text.includes(i) ? '---' : '---:')).join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

// ---------- Fixed costs ----------
const fixed = m.fixedCosts.map((c) => ({ ...c, lkrMonth: perMonth(toLkr(c.qty * c.unit, c.currency), c.period) }));
const fixedTotal = fixed.reduce((s, c) => s + c.lkrMonth, 0);

// ---------- Unit costs per company per month ----------
const u = m.unitCosts;
const serverShare = (u.serverUnitUsd * 2 * fx) / u.companiesPerServerPair;
const storage = u.storageGbPerCompany * u.storageUsdPerGb * fx;
const aiCost = (usage) => (u.aiAllowanceCredits * usage) / u.aiMarkup; // credits are LKR at the markup; real cost is credits / markup
const licence = m.prices.items.find((i) => i.code === 'licence');
const price = licence.public.month;
const wholesale = licence.wholesale.month;

function leaves(p, { referred, card, usage }) {
  const commission = referred ? p * u.commissionRate : 0;
  const fees = card ? p * u.cardFeeRate : 0;
  const cost = commission + fees + serverShare + storage + aiCost(usage);
  return { cost, keep: p - cost };
}
const cases = [
  ['Came on its own, bank transfer', { referred: false, card: false }],
  ['Came on its own, card', { referred: false, card: true }],
  ['Referred by a partner, bank transfer', { referred: true, card: false }],
  ['Referred by a partner, card', { referred: true, card: true }],
];
const mix = m.mix;
const blended = (usage) =>
  price -
  price * u.commissionRate * mix.referredShare -
  price * u.cardFeeRate * mix.cardShare -
  serverShare -
  storage -
  aiCost(usage);
const blendTypical = blended(u.aiUsageTypical);
const wholesaleKeep = wholesale - wholesale * u.cardFeeRate * mix.cardShare - serverShare - storage - aiCost(u.aiUsageTypical);

// ---------- Break-even ----------
const scenarios = [['Running costs only', fixedTotal]];
let acc = fixedTotal;
for (const p of m.people) {
  acc += p.lkrPerMonth;
  scenarios.push([`Plus ${p.name.toLowerCase()} (${lkr(p.lkrPerMonth)})`, acc]);
}

// ---------- Add-ons and AI packs ----------
const addOns = m.prices.items
  .filter((i) => i.code !== 'licence')
  .map((i) => {
    // An extra company gets its own AI allowance and server share; a website only a little server and storage.
    const cost = i.code === 'extra_company' ? serverShare + storage + aiCost(u.aiUsageTypical) : serverShare / 2 + storage / 2;
    const fees = i.public.month * u.cardFeeRate * mix.cardShare;
    const commission = i.public.month * u.commissionRate * mix.referredShare;
    return [i.name, lkr(i.public.month), lkr(cost + fees + commission), lkr(i.public.month - cost - fees - commission), pct((i.public.month - cost - fees - commission) / i.public.month)];
  });
const effMarkup = (u.aiMarkup * m.fx.configuredInBookOne) / fx;
const packs = m.prices.aiPacks.map((p) => {
  const providerLkr = (p.credits / u.aiMarkup) * (fx / m.fx.configuredInBookOne);
  const fees = p.price * u.cardFeeRate * mix.cardShare;
  return [p.code, lkr(p.price), lkr(providerLkr), lkr(fees), lkr(p.price - providerLkr - fees), pct((p.price - providerLkr - fees) / p.price)];
});

// ---------- Growth ----------
const baseServers = m.fixedCosts.find((c) => c.id === 'vps')?.qty ?? 2;
const growth = m.growth.map((g) => {
  const revenue = g.customers * price;
  const extraServers = Math.max(0, g.servers - baseServers) * u.serverUnitUsd * fx;
  const storageGb = Math.max(0, g.customers * u.storageGbPerCompany - 10);
  const storageCost = storageGb * u.storageUsdPerGb * fx;
  const variable = g.customers * (price * u.commissionRate * mix.referredShare + price * u.cardFeeRate * mix.cardShare + aiCost(u.aiUsageTypical));
  const costs = fixedTotal + extraServers + storageCost + variable;
  return [lkr(g.customers), String(g.servers), lkr(revenue), lkr(costs), lkr(revenue - costs), pct((revenue - costs) / revenue)];
});

const yearly = licence.public.year;
const out = [
  `Generated by \`pnpm pricing:calc\` from \`cost-model.json\` ${m.version} (${m.asOf}), 1 USD = LKR ${fx}. Prices before VAT.`,
  '',
  '### Fixed costs a month',
  '',
  table(
    ['Item', 'Quantity × price', 'LKR / month'],
    [...fixed.map((c) => [c.name, `${c.qty} × ${c.currency} ${c.unit} / ${c.period}`, lkr(c.lkrMonth)]), ['**Total**', '', `**${lkr(fixedTotal)}**`]],
    [0, 1],
  ),
  '',
  '### What one company costs a month',
  '',
  table(
    ['Cost', 'LKR', 'Basis'],
    [
      ['Server share', lkr(serverShare), `2 × USD ${u.serverUnitUsd} for ${u.companiesPerServerPair} companies`],
      ['Storage and backups', lkr(storage), `${u.storageGbPerCompany} GB × USD ${u.storageUsdPerGb}`],
      ['AI allowance, typical use', lkr(aiCost(u.aiUsageTypical)), `${u.aiAllowanceCredits} credits × ${pct(u.aiUsageTypical)} used ÷ markup ${u.aiMarkup}`],
      ['AI allowance, all used', lkr(aiCost(u.aiUsageWorst)), `${u.aiAllowanceCredits} credits ÷ markup ${u.aiMarkup}`],
      ['Card fee, if paid by card', lkr(price * u.cardFeeRate), `${pct(u.cardFeeRate)} of ${lkr(price)}`],
      ['Partner commission, if referred', lkr(price * u.commissionRate), `${pct(u.commissionRate)} of ${lkr(price)}`],
    ],
    [0, 2],
  ),
  '',
  `### What BookOne keeps from one licence (LKR ${lkr(price)} a month)`,
  '',
  table(
    ['Customer', 'Keeps, typical AI use', 'Margin', 'Keeps, all AI used'],
    [
      ...cases.map(([name, c]) => {
        const t = leaves(price, { ...c, usage: u.aiUsageTypical });
        const w = leaves(price, { ...c, usage: u.aiUsageWorst });
        return [name, lkr(t.keep), pct(t.keep / price), lkr(w.keep)];
      }),
      [`**Blended** (${pct(mix.referredShare)} referred, ${pct(mix.cardShare)} by card)`, `**${lkr(blendTypical)}**`, `**${pct(blendTypical / price)}**`, lkr(blended(u.aiUsageWorst))],
      [`Partner wholesale (LKR ${lkr(wholesale)})`, lkr(wholesaleKeep), pct(wholesaleKeep / wholesale), ''],
    ],
  ),
  '',
  `Yearly licence LKR ${lkr(yearly)} = LKR ${lkr(yearly / 12)} a month, ${pct(1 - yearly / (price * 12))} below twelve monthly payments.`,
  '',
  '### Break-even',
  '',
  table(
    ['Target', 'Cost to cover a month', 'Paying customers needed'],
    scenarios.map(([name, cost]) => [name, lkr(cost), `**${Math.ceil(cost / blendTypical)}**`]),
  ),
  '',
  '### Add-ons',
  '',
  table(['Add-on', 'Price a month', 'Costs (blended)', 'Keeps', 'Margin'], addOns),
  '',
  `### AI packs (markup ${u.aiMarkup}, BookOne converts at LKR ${m.fx.configuredInBookOne} for a dollar: effective markup ${effMarkup.toFixed(2)})`,
  '',
  table(['Pack', 'Price', 'Provider cost', 'Card fees (blended)', 'Keeps', 'Margin'], packs),
  '',
  '### Growth (before anyone is paid)',
  '',
  table(['Customers', 'Servers', 'Revenue a month', 'Costs a month', 'Profit a month', 'Margin'], growth),
].join('\n');

console.log(out);

if (process.argv.includes('--write')) {
  const doc = readFileSync(docPath, 'utf8');
  const start = '<!-- calc:start -->';
  const end = '<!-- calc:end -->';
  const a = doc.indexOf(start);
  const b = doc.indexOf(end);
  if (a < 0 || b < a) {
    console.error(`PRICING_AND_COSTING.md has no ${start} … ${end} section.`);
    process.exit(1);
  }
  writeFileSync(docPath, `${doc.slice(0, a + start.length)}\n${out}\n${doc.slice(b)}`);
  console.error('\nPRICING_AND_COSTING.md updated.');
}
