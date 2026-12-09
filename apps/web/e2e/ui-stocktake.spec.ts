import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Inventory → Stocktakes (v2.50.0). Static fixtures with the real globals.css and the markup the components render:
 * the count sheet (good and damaged per line, Save), the review table (nine columns) and the start form.
 * Layout check: nothing overlaps, nothing leaves its card, controls keep a gap from the card edge.
 */
const css = readFileSync(path.resolve(__dirname, '../src/app/globals.css'), 'utf8');

const qty = (id: string, label: string, value: string) =>
  `<div class="field stk-qty-field"><label for="${id}">${label}</label><input id="${id}" class="input" inputmode="decimal" value="${value}" /></div>`;

const countRow = (i: number, name: string) => `<tr>
  <td><strong>${name}</strong><span class="stk-sku">HW-${String(i).padStart(3, '0')}</span>${i === 3 ? '<span class="badge info">Found</span>' : ''}</td>
  <td class="num">${100 + i}</td>
  <td class="num"><form id="f${i}"></form>${qty(`g${i}`, 'Good', i % 2 ? '92' : '')}</td>
  <td class="num">${qty(`d${i}`, 'Damaged', i % 2 ? '5' : '')}</td>
  <td class="stk-save-cell"><button type="button" class="button primary" id="save${i}">Save</button></td>
</tr>`;

const reviewRow = (i: number) => `<tr>
  <td class="stk-pick"><input type="checkbox" aria-label="Choose" /></td>
  <td><strong>Claw hammer 16 oz with fibreglass handle ${i}</strong><span class="stk-sku">HW-00${i}</span></td>
  <td class="num">100</td><td class="num">92</td><td class="num">5</td><td class="num stk-short">-3</td>
  <td class="num">LKR 1,500.00</td><td><span class="badge danger">Difference</span></td>
  <td class="stk-row-actions"><button type="button" class="pdh-quiet stk-link-button" id="out${i}">Leave out</button></td>
</tr>`;

const guide = `<aside class="ux-guide" id="guide"><h2>At a glance</h2><dl class="ux-statement stk-glance">
  <div><dt>Lines </dt><dd>120</dd></div><div><dt>Differ </dt><dd>4</dd></div>
  <div class="is-total"><dt>Estimated difference </dt><dd>LKR -12,500.00</dd></div></dl></aside>`;

function page(body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stocktake fixture</title><style>${css}</style></head>
<body style="margin:0"><div class="workspace ux-page"><div class="ux-split"><div class="ux-main">${body}</div>${guide}</div></div></body></html>`;
}

const countSheet = page(`<section class="ux-card" id="card"><div class="ux-card-head"><h2>Count sheet</h2><span>Colombo store · Full count</span></div>
  <div class="table-wrap"><table class="table stk-table stk-count-table" id="table"><thead><tr><th>Item</th><th class="num">Expected</th><th class="num" id="hGood">Good</th><th class="num" id="hDmg">Damaged</th><th aria-label="Save"></th></tr></thead>
  <tbody>${['Claw hammer 16 oz', 'Hand saw 22 inch', 'Blue tarp 3 x 4 m', 'Wood screws 2 inch (box of 200)'].map((n, i) => countRow(i, n)).join('')}</tbody></table></div></section>`);

const review = page(`<section class="ux-card" id="card"><div class="ux-card-head"><h2>Counted against expected</h2><span>Colombo store</span></div>
  <div class="table-wrap"><table class="table stk-table" id="table"><thead><tr><th></th><th>Item</th><th class="num">Expected</th><th class="num">Good</th>
  <th class="num">Damaged</th><th class="num">Difference</th><th class="num">Est. value</th><th>Status</th><th></th></tr></thead>
  <tbody>${[1, 2, 3].map(reviewRow).join('')}</tbody></table></div>
  <div class="ux-card-foot stk-review-foot" id="foot"><button class="button secondary" id="recount">Recount chosen lines (2)</button>
  <div class="stk-actions"><button class="button primary" id="decide">Hand over differences</button></div></div></section>`);

const start = page(`<form class="ux-card" id="card"><div class="ux-card-head"><h2>What to count</h2><span>Costing: FIFO</span></div>
  <div class="ux-card-body ux-form-grid stk-grid" id="grid">
    <div class="field"><label for="loc">Location</label><input id="loc" class="input" /></div>
    <div class="field"><label for="type">Count</label><input id="type" class="input" /></div>
    <div class="field"><label for="date">Count date</label><input id="date" class="input" /><p class="field-help">The date the count is for.</p></div>
    <div class="stk-wide stk-chosen"><div class="field"><label for="add">Add a product to count</label><input id="add" class="input" /></div>
      <ul class="stk-chips">${['Claw hammer 16 oz (HW-001)', 'Hand saw 22 inch (HW-002)', 'Blue tarp (HW-003)'].map((c) => `<li><span>${c}</span><button type="button" class="stk-chip-remove" aria-label="Remove">×</button></li>`).join('')}</ul></div>
    <div class="field stk-wide"><label for="note">Note</label><input id="note" class="input" /></div>
  </div><div class="ux-card-foot"><a class="pdh-quiet">Cancel</a><button type="submit" class="button primary" id="go">Start counting</button></div></form>`);

// Release B (v2.51.0): the posting panel — blockers, three account pickers, the plan with a value box per damaged line, Post.
const select = (id: string, label: string, value: string) =>
  `<div class="field"><label for="${id}">${label}</label><input id="${id}" class="input" value="${value}" /><p class="field-help">Missing goods leave stock at their cost.</p></div>`;
const planRow = (i: number, damaged: boolean) => `<tr>
  <td><strong>Floor tiles 60 x 60 cm, glazed, box of 4 ${i}</strong></td><td class="num stk-short">-3</td><td class="num">${damaged ? '5' : '—'}</td>
  <td class="num">LKR 500.00</td><td class="num">${damaged ? qty(`nrv${i}`, 'Value a unit', '200') : ''}</td>
</tr>`;
const postPanel = page(`<section class="ux-card" id="card"><div class="ux-card-head"><h2>Post the stocktake</h2><span>Owner or Admin approval</span></div>
  <div class="stk-post-body"><ul class="stk-blockers" id="blockers"><li>1 line is still to count. Count it or leave it out with a reason.</li></ul>
  <div class="stk-grid" id="accounts">${select('a1', 'Shortage account', 'Stock losses (6800)')}${select('a2', 'Surplus account', 'Stock losses (6800)')}${select('a3', 'Write-down account', 'Inventory write-down (6810)')}</div>
  <div class="table-wrap"><table class="table stk-table" id="table"><thead><tr><th>Item</th><th class="num">Difference</th><th class="num">Damaged</th>
  <th class="num">Est. cost a unit</th><th class="num" id="hNrv">Value a unit</th></tr></thead><tbody>${[0, 1, 2].map((i) => planRow(i, i !== 1)).join('')}</tbody></table></div>
  <p class="field-help" id="help">Damaged stock stays yours and moves to its quarantine place, not offered for sale.</p></div>
  <div class="ux-card-foot stk-review-foot" id="foot"><span class="field-help" id="note">Uses the actual lot cost at posting; the estimate above may differ slightly.</span>
  <button type="button" class="button primary" id="post">Post stocktake</button></div></section>`);

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number };

async function boxes(p: Page, selector: string): Promise<Box[]> {
  return p.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    }),
  );
}

const overlaps = (a: Box, b: Box) => a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5;

async function expectInsideCard(p: Page, selector: string) {
  const [card] = await boxes(p, '#card');
  for (const b of await boxes(p, selector)) {
    expect(b.x, `${selector} starts inside the card`).toBeGreaterThanOrEqual(card!.x);
    expect(b.right, `${selector} ends inside the card`).toBeLessThanOrEqual(card!.right + 0.5);
  }
}

for (const [width, height] of [
  [1920, 911],
  [1366, 768],
  [768, 1024],
] as const) {
  test.describe(`Stocktake screens at ${width}x${height}`, () => {
    test.beforeEach(async ({ page: p }) => {
      await p.setViewportSize({ width, height });
    });

    test('count sheet: good, damaged and Save sit in one row without overlapping, inside the card', async ({ page: p }) => {
      await p.setContent(countSheet, { waitUntil: 'domcontentloaded' });
      for (let i = 0; i < 4; i += 1) {
        const [good] = await boxes(p, `#g${i}`);
        const [dmg] = await boxes(p, `#d${i}`);
        const [save] = await boxes(p, `#save${i}`);
        expect(overlaps(good!, dmg!), 'good and damaged do not overlap').toBe(false);
        expect(overlaps(dmg!, save!), 'damaged and Save do not overlap').toBe(false);
        expect(Math.abs(good!.y - dmg!.y), 'good and damaged on one line').toBeLessThan(2);
        expect(good!.width, 'the quantity box is wide enough to type in').toBeGreaterThanOrEqual(70);
        // Owner report 2026-12-09 (staging): the boxes sat at the left of their cells, far from the right-aligned headings.
        const [hGood] = await boxes(p, '#hGood');
        const [hDmg] = await boxes(p, '#hDmg');
        expect(Math.abs(hGood!.right - good!.right), 'the Good box sits under its heading').toBeLessThanOrEqual(16);
        expect(Math.abs(hDmg!.right - dmg!.right), 'the Damaged box sits under its heading').toBeLessThanOrEqual(16);
      }
      // The visually hidden labels do not take space.
      const label = await p.locator('label[for="g0"]').evaluate((el) => el.getBoundingClientRect().width);
      expect(label).toBeLessThanOrEqual(1);
      await expectInsideCard(p, '.stk-save-cell .button');
      const wrap = await p.locator('.table-wrap').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(wrap, 'the count sheet fits without sideways scrolling').toBe(true);
    });

    test('review: the decision buttons do not overlap and keep inside the card', async ({ page: p }) => {
      await p.setContent(review, { waitUntil: 'domcontentloaded' });
      const [recount] = await boxes(p, '#recount');
      const [decide] = await boxes(p, '#decide');
      expect(overlaps(recount!, decide!)).toBe(false);
      await expectInsideCard(p, '#recount, #decide');
      const [card] = await boxes(p, '#card');
      expect(card!.right - decide!.right, 'the main action keeps a gap from the card edge').toBeGreaterThanOrEqual(8);
      // Long names wrap in their cell; the numbers stay on one line.
      const numbers = await boxes(p, '#table tbody tr:first-child td.num');
      const heights = new Set(numbers.map((n) => Math.round(n.height)));
      expect(heights.size).toBe(1);
      for (const n of await p.locator('#table td.num').allInnerTexts()) expect(n.includes('\n')).toBe(false);
    });

    test('posting panel: accounts, value boxes and Post do not overlap and keep inside the card', async ({ page: p }) => {
      await p.setContent(postPanel, { waitUntil: 'domcontentloaded' });
      const fields = await boxes(p, '#accounts > .field');
      for (let a = 0; a < fields.length; a += 1) {
        for (let b = a + 1; b < fields.length; b += 1) expect(overlaps(fields[a]!, fields[b]!), `account fields ${a} and ${b}`).toBe(false);
      }
      await expectInsideCard(p, '#blockers, #accounts .input, #post, #note');
      const [card] = await boxes(p, '#card');
      const [blockers] = await boxes(p, '#blockers');
      expect(blockers!.x - card!.x, 'the blockers keep a gap from the card edge').toBeGreaterThanOrEqual(8);
      const [input] = await boxes(p, '#a1');
      expect(input!.x - card!.x, 'the account box keeps a gap from the card edge').toBeGreaterThanOrEqual(8);
      const [post] = await boxes(p, '#post');
      const [note] = await boxes(p, '#note');
      expect(overlaps(post!, note!), 'the note and Post do not overlap').toBe(false);
      expect(card!.right - post!.right, 'Post keeps a gap from the card edge').toBeGreaterThanOrEqual(8);
      const [h] = await boxes(p, '#hNrv');
      for (const i of [0, 2]) {
        const [nrv] = await boxes(p, `#nrv${i}`);
        expect(Math.abs(h!.right - nrv!.right), 'the value box sits under its heading').toBeLessThanOrEqual(16);
        expect(nrv!.width, 'the value box is wide enough to type in').toBeGreaterThanOrEqual(70);
      }
      for (const n of await p.locator('#table td.num').allInnerTexts()) expect(n.includes('\n')).toBe(false);
    });

    test('start form: fields, chips and the Start button do not overlap', async ({ page: p }) => {
      await p.setContent(start, { waitUntil: 'domcontentloaded' });
      const fields = await boxes(p, '#grid > .field, #grid > .stk-chosen');
      for (let a = 0; a < fields.length; a += 1) {
        for (let b = a + 1; b < fields.length; b += 1) expect(overlaps(fields[a]!, fields[b]!), `fields ${a} and ${b}`).toBe(false);
      }
      const chips = await boxes(p, '.stk-chips li');
      for (let a = 0; a < chips.length; a += 1) {
        for (let b = a + 1; b < chips.length; b += 1) expect(overlaps(chips[a]!, chips[b]!)).toBe(false);
      }
      await expectInsideCard(p, '#grid .input, .stk-chips li, #go');
      const [card] = await boxes(p, '#card');
      const [go] = await boxes(p, '#go');
      expect(card!.right - go!.right, 'Start keeps a gap from the card edge').toBeGreaterThanOrEqual(8);
    });
  });
}
