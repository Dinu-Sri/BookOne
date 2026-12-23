import { tick } from './layout.mjs';

// What the assistant really does today. Sample figures, the same ones as on the other screens.
const rows = (list) => `<table><tbody>${list.map(([a, b, k]) => `<tr${k ? ` class="${k}"` : ''}><td>${a}</td><td class="num">${b}</td></tr>`).join('')}</tbody></table>`;
const bar = (x, y, h, label, value, k) => `<g><rect class="col ${k}" x="${x}" y="${y}" width="62" height="${h}" rx="7"/><text x="${x + 31}" y="${y - 9}">${value}</text><text class="axis" x="${x + 31}" y="211">${label}</text></g>`;
const pair = (a, b, amount) => `<li><span>${a}</span><b>${amount}</b><i>${tick}</i><span>${b}</span></li>`;

const scenes = [
  { id: 'pnl', tab: 'Profit and loss', q: 'Did we make money in November?', tool: 'Read Profit or loss, November 2026',
    card: rows([['Revenue', '3,240,000'], ['Cost of sales', '(1,944,000)'], ['Gross profit', '1,296,000', 'sum'], ['Running costs', '(683,100)'], ['Profit', '612,900', 'sum last']]),
    a: 'Yes. You made 612,900, which is 18.9 % of sales.' },
  { id: 'chart', tab: 'A chart', q: 'Where did the money go?', tool: 'Opened the chart in Reports',
    card: `<svg class="chart" viewBox="0 0 340 220" role="img" aria-label="Chart. Revenue 3.24 million, cost of sales 1.94 million, running costs 0.68 million, profit 0.61 million."><path class="base" d="M8 192H332"/>${bar(14, 30, 162, 'Revenue', '3.24m', 'in')}${bar(98, 30, 97, 'Cost of sales', '1.94m', 'less')}${bar(182, 127, 34, 'Running', '0.68m', 'less')}${bar(266, 161, 31, 'Profit', '0.61m', 'end')}</svg>`,
    a: 'Cost of sales took 60 cents of every rupee. The report behind the chart is one click away.' },
  { id: 'recon', tab: 'Bank matching', q: 'What is left on the bank statement?', tool: 'Compared the statement with your books',
    card: `<ul class="pairs">${pair('CEB ONLINE PMT', 'Bill BILL-0137', '18,450')}${pair('CHQ DEP 004512', 'Kandy Traders', '212,000')}${pair('SERVICE CHG', 'Bank charges', '350')}</ul>`,
    a: 'Three suggestions are ready, each with its reason. You confirm them.' },
  { id: 'owes', tab: 'Who owes you', q: 'Who owes me the most?', tool: 'Read customer balances',
    card: `<ul class="owe"><li><span>Kandy Traders</span><b>212,000</b><i></i></li><li><span>Silva Hardware</span><b>54,750</b><i></i></li><li><span>Lagoon Cafe</span><b>18,900</b><i></i></li></ul>`,
    a: 'Kandy Traders, with 212,000. Silva Hardware is six days late with 54,750.' },
  { id: 'vat', tab: 'VAT', q: 'How much VAT do we owe?', tool: 'Read VAT summary, November 2026',
    card: rows([['VAT on sales', '583,200'], ['VAT on purchases', '(349,920)'], ['VAT to pay', '233,280', 'sum last']]),
    a: '233,280 for November. Your accountant files the return.' },
];

export const orbit = `<section class="pad orbit" id="orbit"><div class="wrap">
  <div class="head"><h2>Meet Orbit. Ask, and it does the looking up.</h2><p>Orbit is the assistant inside BookOne. It reads your reports, finds bank matches and shows the figures behind every answer.</p></div>
  <!--demo--><div class="tabs orbit-stage" data-tabs data-orbit>
    <div class="orbit-side"><svg class="mascot" viewBox="0 0 96 96" aria-hidden="true"></svg><p class="mood" aria-hidden="true" data-mood>Ready when you are</p>
      <div class="tablist" role="tablist" aria-label="Things Orbit can do">${scenes.map((s, i) => `<button type="button" role="tab" id="o-${s.id}" aria-controls="os-${s.id}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${s.tab}</button>`).join('')}</div></div>
    <div class="orbit-screen">${scenes.map((s) => `<div class="scene" role="tabpanel" id="os-${s.id}" aria-labelledby="o-${s.id}"><p class="q">${s.q}</p><p class="used">${s.tool}</p><div class="answer"><div class="card">${s.card}</div><p class="a">${s.a}</p></div></div>`).join('\n')}</div>
  </div>
  <!--/demo--><p class="more"><span class="small">Sample figures. Orbit sees only what the person asking may see, and it cannot post to your books.</span><a href="/ai-and-people/">What the AI may and may not do</a></p>
</div></section>`;
