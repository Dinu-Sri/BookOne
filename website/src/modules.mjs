// One entry per part of the product: used by the home tabs and the Features page.
// Every point is a built feature with a help page. Sample figures are made up.
export const modules = [
  { id: 'sales', name: 'Sales', line: 'From quotation to money in the bank.',
    points: ['Quotations, orders, invoices, advances and returns', 'Credit limits for each customer', 'Post-dated and returned cheques in a register', 'Your own print designs, with the parts a tax invoice needs kept in'],
    screen: { title: 'Invoices', figure: ['Customers owe', '1,284,500'], head: ['Invoice', 'Customer', 'State', 'LKR'],
      rows: [['INV-0218', 'Perera Stores', 'Paid', '86,400', 'ok'], ['INV-0219', 'Kandy Traders', 'Cheque, 28 Jan', '212,000', 'wait'], ['INV-0220', 'Silva Hardware', 'Overdue 6 days', '54,750', 'bad'], ['INV-0221', 'Lagoon Cafe', 'Sent', '18,900', '']] } },
  { id: 'purchases', name: 'Purchases', line: 'Know what you owe, and pay it once.',
    points: ['Goods received, supplier bills and cash purchases', 'Withholding tax kept back when it is due, with certificates', 'Bills drafted by an AI assistant wait for approval', 'Pay several bills in one payment'],
    screen: { title: 'Bills to pay', figure: ['Due this week', '361,180'], head: ['Bill', 'Supplier', 'State', 'LKR'],
      rows: [['BILL-0142', 'Lanka Print House', 'Drafted by AI', '42,480', 'ai'], ['BILL-0143', 'R. Silva', 'WHT 7,500 kept', '150,000', 'wait'], ['BILL-0144', 'Metro Packaging', 'Approved', '168,700', 'ok']] } },
  { id: 'stock', name: 'Stock', line: 'What you have, where it is, what it cost.',
    points: ['Several locations, with transfers between them', 'Cost worked out for you on every sale', 'Blind stocktakes: counters never see the expected number', 'Event hire: stock goes out, comes back, gets washed or repaired'],
    screen: { title: 'Stock', figure: ['Value at cost', '4,906,300'], head: ['Item', 'Location', 'State', 'Qty'],
      rows: [['PVC pipe 20 mm', 'Main store', 'In stock', '420', 'ok'], ['Wall paint 4 L', 'Kandy shop', 'Low', '6', 'wait'], ['Door lock set', 'On the way', 'Transfer', '24', ''], ['LED bulb 9 W', 'Main store', 'Counting', '310', 'ai']] } },
  { id: 'pos', name: 'Shop counter', line: 'A till that writes your accounts.',
    points: ['Cash, card, bank or part of each', 'Shifts that close with a Z-report', 'Loyalty points customers can spend', 'As many tills as you need at no extra cost'],
    screen: { title: 'Till 1, morning shift', figure: ['Taken so far', '148,250'], head: ['Bill', 'Paid by', 'Points', 'LKR'],
      rows: [['0871', 'Cash', '12', '1,240', 'ok'], ['0872', 'Cash and card', '86', '8,600', 'ok'], ['0873', 'Card, 200 points', '31', '3,150', 'ok']] } },
  { id: 'online', name: 'Online shop', line: 'A shop on the web that shares your stock.',
    points: ['Make a brand website from a template, with one included', 'Bank transfer and cash on delivery, with delivery by district', 'Or connect the WooCommerce or custom site you have', 'Orders arrive in the same books as the counter'],
    screen: { title: 'Online orders', figure: ['Today', '9 orders'], head: ['Order', 'Going to', 'State', 'LKR'],
      rows: [['W-1093', 'Galle', 'Cash on delivery', '6,900', 'wait'], ['W-1094', 'Colombo 05', 'Slip to check', '12,450', 'ai'], ['W-1095', 'Jaffna', 'Dispatched', '4,300', 'ok']] } },
  { id: 'accounts', name: 'Accounts', line: 'Books that are ready before month end.',
    points: ['Every sale, bill and payment posts itself', 'Bank reconciliation from the statement file your bank gives you', 'Fixed assets with depreciation and physical checks', 'Profit and loss, balance sheet, cash flow, and locked months'],
    screen: { title: 'Profit and loss, this month', figure: ['Profit', '612,900'], head: ['Line', '', 'Against last month', 'LKR'],
      rows: [['Sales', '', 'Up 8 %', '3,240,000', 'ok'], ['Cost of goods', '', 'Up 5 %', '1,944,000', ''], ['Running costs', '', 'Down 2 %', '683,100', 'ok']] } },
  { id: 'tax', name: 'Tax', line: 'The tax side, kept up as you work.',
    points: ['VAT tax invoices with both TINs and the VAT shown apart', 'Output VAT, input VAT and VAT to pay for the month', 'VAT on shared costs split between taxed and exempt sales', 'Withholding tax tracked until it is paid to the IRD'],
    screen: { title: 'Tax this month', figure: ['VAT to pay', '233,280'], head: ['Tax', '', 'State', 'LKR'],
      rows: [['VAT on sales', '18 %', 'From invoices', '583,200', ''], ['VAT on purchases', '18 %', 'From bills', '349,920', ''], ['Withholding tax', '5 %', 'Pay by the 15th', '7,500', 'wait']] } },
];

export const screen = (m) => {
  const s = m.screen;
  return `<figure class="screen"><div class="screen-bar"><b>${s.title}</b><span>${s.figure[0]} <strong>${s.figure[1]}</strong></span></div>
<table><thead><tr>${s.head.map((h, i) => `<th${i === 3 ? ' class="num"' : ''}>${h || '<span class="sr">Detail</span>'}</th>`).join('')}</tr></thead><tbody>
${s.rows.map(([a, b, c, d, k]) => `<tr><td${/^[A-Z]+-\d+$/.test(a) ? ' class="code"' : ''}>${a}</td><td>${b}</td><td><span class="state ${k}">${c}</span></td><td class="num">${d}</td></tr>`).join('')}
</tbody></table></figure>`;
};
