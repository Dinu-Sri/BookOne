"""
Independent integer-cent model of the CoreGuard golden companies GC-001 and GC-002.

This file does NOT import or run BookOne. It encodes the accounting treatment
written in the workbook's Assumptions sheet and produces:
  - the journal each event must produce (or the rejection it must get)
  - FIFO layers, AR/AP documents and allocations, VAT records, advances
  - month-end trial balances and statements

All money is integer cents. Quantities are integers.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict
from dataclasses import dataclass, field

VAT_RATE_BP = 1800  # 18.00 %


def vat_on_net(net_c: int) -> int:
    """VAT on a net amount, rounded half-up to the cent (SL-02)."""
    assert net_c >= 0
    return (net_c * VAT_RATE_BP + 5000) // 10000


def vat_in_gross(gross_c: int) -> int:
    """VAT contained in a VAT-inclusive amount (advance receipts, SL-03): gross x 18/118."""
    return (gross_c * 18 * 2 + 118) // (118 * 2)


def c(rupees: str | int | float) -> int:
    """'1,234.56' -> 123456 cents (exact, from a string)."""
    s = str(rupees).replace(",", "")
    neg = s.startswith("-")
    s = s.lstrip("-")
    if "." in s:
        whole, frac = s.split(".")
        frac = (frac + "00")[:2]
    else:
        whole, frac = s, "00"
    v = int(whole) * 100 + int(frac)
    return -v if neg else v


def d(s: str) -> dt.date:
    return dt.date.fromisoformat(s)


# ───────────────────────────── chart of accounts ─────────────────────────────
# code, name, type, normal side, statement line, cash & cash equivalent?
CHART_GC001 = [
    ("1000", "Cash on Hand", "asset", "debit", "Cash and cash equivalents", True),
    ("1100", "Commercial Bank", "asset", "debit", "Cash and cash equivalents", True),
    ("1101", "Sampath Bank (custom bank account)", "asset", "debit", "Cash and cash equivalents", True),
    ("1200", "Card Clearing", "asset", "debit", "Trade and other receivables", False),
    ("1300", "Accounts Receivable", "asset", "debit", "Trade and other receivables", False),
    ("1360", "Staff Advances", "asset", "debit", "Trade and other receivables", False),
    ("2300", "Input VAT", "asset", "debit", "VAT payable (net)", False),
    ("5100", "Inventory", "asset", "debit", "Inventories", False),
    ("2100", "Accounts Payable", "liability", "credit", "Trade and other payables", False),
    ("2150", "Goods Received Not Invoiced", "liability", "credit", "Trade and other payables", False),
    ("2200", "Output VAT", "liability", "credit", "VAT payable (net)", False),
    ("2410", "Customer Advances", "liability", "credit", "Customer advances (contract liabilities)", False),
    ("3000", "Owner Equity", "equity", "credit", "Equity", False),
    ("4000", "Sales Revenue", "revenue", "credit", "Revenue", False),
    ("4100", "Sales Returns", "revenue", "debit", "Revenue", False),
    ("5000", "Cost of Goods Sold", "expense", "debit", "Cost of sales", False),
    ("6000", "Marketing Expense", "expense", "debit", "Administrative and selling expenses", False),
    ("6400", "Travel Expense", "expense", "debit", "Administrative and selling expenses", False),
    ("6500", "Office Supplies Expense", "expense", "debit", "Administrative and selling expenses", False),
    ("6600", "Bank Charges", "expense", "debit", "Finance costs (bank and card charges)", False),
    ("6800", "General Expense", "expense", "debit", "Administrative and selling expenses", False),
]

CHART_GC002 = [
    ("1000", "Cash on Hand", "asset", "debit", "Cash and cash equivalents", True),
    ("1100", "Commercial Bank", "asset", "debit", "Cash and cash equivalents", True),
    ("3000", "Owner Equity", "equity", "credit", "Owner's capital", False),
    ("3100", "Owner Drawings", "equity", "debit", "Owner's drawings", False),
    ("4000", "Sales Revenue", "revenue", "credit", "Revenue", False),
    ("5000", "Cost of Goods Sold", "expense", "debit", "Cost of sales (materials)", False),
    ("6100", "Rent Expense", "expense", "debit", "Operating expenses", False),
    ("6200", "Utilities Expense", "expense", "debit", "Operating expenses", False),
    ("6600", "Bank Charges", "expense", "debit", "Operating expenses", False),
    ("6800", "General Expense", "expense", "debit", "Operating expenses", False),
]


@dataclass
class Line:
    event: str
    entry: str          # journal entry id (one per posting)
    date: dt.date
    account: str
    party: str | None
    debit: int
    credit: int
    memo: str
    cf: str | None = None   # cash-flow class, only on cash & cash-equivalent lines


@dataclass
class Layer:
    layer_id: str
    product: str
    location: str
    received: dt.date
    seq: int
    qty: int
    unit_cost: int
    source: str


@dataclass
class Doc:
    doc_no: str
    kind: str        # invoice | credit_note | bill | debit_note | receipt | payment | refund | advance
    ledger: str      # AR | AP
    party: str
    date: dt.date
    net: int = 0
    vat: int = 0
    total: int = 0
    event: str = ""
    ref: str = ""
    linked: str | None = None
    payer: str | None = None
    third_party: dict | None = None


@dataclass
class Alloc:
    alloc_id: str
    event: str
    date: dt.date
    from_doc: str     # receipt / payment / credit note / debit note / advance / refund
    to_doc: str       # invoice / bill / credit note (for refunds)
    amount: int
    operation_key: str


class Company:
    def __init__(self, code: str, chart):
        self.code = code
        self.chart = {a[0]: a for a in chart}
        self.lines: list[Line] = []
        self.entry_seq = 0
        self.layers: list[Layer] = []
        self.layer_seq = 0
        self.stock_moves: list[dict] = []
        self.docs: dict[str, Doc] = {}
        self.allocs: list[Alloc] = []
        self.vat_records: list[dict] = []
        self.events: list[dict] = []
        self.issues: dict[str, list] = {}      # sale doc -> list of (layer_id, qty, cost)
        self.advances: list[dict] = []
        self.closed: list[dict] = []
        self.locked_through: dt.date | None = None
        self.op_keys: dict[str, str] = {}
        self.doc_lines: list[dict] = []     # document arithmetic shown to the CA
        self.adv_moves: list[dict] = []     # advance / deposit ledger movements (document level)
        self.modules: dict[str, str] = {}   # event id -> BookOne module the event needs (if not built yet)

    # ── journal ──
    def post(self, event: str, date: dt.date, lines: list[tuple], memo: str) -> str:
        if self.locked_through and date <= self.locked_through:
            raise AssertionError(f"{event}: posting into a closed period")
        self.entry_seq += 1
        entry = f"{self.code}-J{self.entry_seq:03d}"
        dr = cr = 0
        for ln in lines:
            acct, party, side, amt = ln[:4]
            cf = ln[4] if len(ln) > 4 else None
            assert acct in self.chart, acct
            assert amt > 0, (event, ln)
            is_cash = self.chart[acct][5]
            assert (cf is not None) == is_cash, (event, acct, cf)
            if side == "D":
                self.lines.append(Line(event, entry, date, acct, party, amt, 0, memo, cf)); dr += amt
            else:
                self.lines.append(Line(event, entry, date, acct, party, 0, amt, memo, cf)); cr += amt
        assert dr == cr, (event, dr, cr)
        return entry

    def balance(self, acct: str, through: dt.date, party: str | None = None, start: dt.date | None = None) -> int:
        """Debit-positive balance."""
        return sum(l.debit - l.credit for l in self.lines
                   if l.account == acct and l.date <= through and (start is None or l.date >= start)
                   and (party is None or l.party == party))

    # ── stock ──
    def receive(self, event, date, product, location, qty, unit_cost, source) -> str:
        self.layer_seq += 1
        lid = f"L{self.layer_seq:02d}"
        self.layers.append(Layer(lid, product, location, date, self.layer_seq, qty, unit_cost, source))
        self.stock_moves.append(dict(event=event, date=date, product=product, location=location, layer=lid,
                                     qty=qty, unit_cost=unit_cost, value=qty * unit_cost, kind="receipt", doc=source))
        return lid

    def _fifo(self, product, location):
        return sorted([l for l in self.layers if l.product == product and l.location == location and l.qty > 0],
                      key=lambda l: (l.received, l.seq))

    def on_hand(self, product, location):
        return sum(l.qty for l in self.layers if l.product == product and l.location == location)

    def issue(self, event, date, product, location, qty, kind, doc) -> tuple[int, list]:
        assert self.on_hand(product, location) >= qty, (event, product, location)
        need = qty
        used = []
        for l in self._fifo(product, location):
            take = min(need, l.qty)
            if take == 0:
                continue
            l.qty -= take
            used.append((l.layer_id, take, l.unit_cost))
            self.stock_moves.append(dict(event=event, date=date, product=product, location=location, layer=l.layer_id,
                                         qty=-take, unit_cost=l.unit_cost, value=-take * l.unit_cost, kind=kind, doc=doc))
            need -= take
            if need == 0:
                break
        return sum(q * u for _, q, u in used), used

    def restore(self, event, date, sale_doc, product, location, qty, doc) -> int:
        """Sales return: put units back into the layers the sale used, most recently consumed first."""
        used = [u for u in self.issues[sale_doc] if u[0] == product]
        need = qty
        value = 0
        for prod, lid, q, cost in reversed(used):
            take = min(need, q)
            layer = next(l for l in self.layers if l.layer_id == lid and l.location == location)
            layer.qty += take
            value += take * cost
            self.stock_moves.append(dict(event=event, date=date, product=product, location=location, layer=lid,
                                         qty=take, unit_cost=cost, value=take * cost, kind="sales_return", doc=doc))
            need -= take
            if need == 0:
                break
        assert need == 0
        return value

    def transfer(self, event, date, product, src, dst, qty, doc):
        _, used = self.issue(event, date, product, src, qty, "transfer_out", doc)
        for lid, q, cost in used:
            orig = next(l for l in self.layers if l.layer_id == lid and l.location == src)
            # same layer id, same receipt date and cost, now at the destination
            self.layers.append(Layer(lid, product, dst, orig.received, orig.seq, q, cost, orig.source))
            self.stock_moves.append(dict(event=event, date=date, product=product, location=dst, layer=lid,
                                         qty=q, unit_cost=cost, value=q * cost, kind="transfer_in", doc=doc))

    def stock_value(self, through: dt.date, product=None, location=None) -> int:
        return sum(m["value"] for m in self.stock_moves if m["date"] <= through
                   and (product is None or m["product"] == product) and (location is None or m["location"] == location))

    # ── documents ──
    def add_doc(self, doc: Doc):
        assert doc.doc_no not in self.docs
        self.docs[doc.doc_no] = doc

    def allocate(self, event, date, from_doc, to_doc, amount, key):
        a = Alloc(f"AL-{len(self.allocs) + 1:03d}", event, date, from_doc, to_doc, amount, key)
        # BR-1 limits
        assert self.unallocated(from_doc, date) >= amount, (event, "exceeds source")
        assert self.open_amount(to_doc, date) >= amount, (event, "exceeds target")
        self.allocs.append(a)

    def unallocated(self, doc_no, through):
        doc = self.docs[doc_no]
        used = sum(a.amount for a in self.allocs if a.from_doc == doc_no and a.date <= through)
        return doc.total - used

    def open_amount(self, doc_no, through):
        """Open amount of an invoice / bill (or of a credit/debit note's unused credit)."""
        doc = self.docs[doc_no]
        settled = sum(a.amount for a in self.allocs if a.to_doc == doc_no and a.date <= through)
        if doc.kind in ("invoice", "bill"):
            return doc.total - settled
        # credit_note / debit_note / receipt / payment / advance: unused part
        return doc.total - sum(a.amount for a in self.allocs if a.from_doc == doc_no and a.date <= through) - settled

    # ── VAT ──
    def vat(self, event, date, kind, doc_no, party, net, vat, box):
        self.vat_records.append(dict(event=event, date=date, kind=kind, doc=doc_no, party=party,
                                     net=net, vat=vat, box=box))

    # ── event log ──
    def ev(self, **kw):
        self.events.append(kw)

    def reject(self, eid, performed, date, etype, summary, inputs, reason, rules):
        self.ev(id=eid, performedOn=performed, date=date, type=etype, summary=summary, inputs=inputs,
                rules=rules, outcome="rejected", rejectReason=reason)


# ═════════════════════════════════════ GC-001 ═════════════════════════════════════

PARTIES_GC001 = [
    # id, kind, name, TIN (fictional), address, notes
    ("CUS-001", "customer", "Galle Hardware Stores (Pvt) Ltd", "999000101", "No. 12, Main Street, Galle", "VAT-registered buyer; credit 30 days"),
    ("CUS-002", "customer", "Kandy Electricals", "999000102", "No. 45, Peradeniya Road, Kandy", "VAT-registered buyer; pays advances"),
    ("CUS-003", "customer", "Negombo Lights (Pvt) Ltd", "999000103", "No. 8, Sea Street, Negombo", "Subsidiary of CUS-004"),
    ("CUS-004", "customer", "Negombo Holdings (Pvt) Ltd", "999000104", "No. 1, Lewis Place, Negombo", "Parent company of CUS-003 (third-party payer)"),
    ("CUS-005", "customer", "Jaffna Traders", "999000105", "No. 22, Hospital Road, Jaffna", "Pays before any invoice exists"),
    ("CUS-POS", "customer", "Walk-in customer (POS)", "", "", "Point-of-sale customer, no credit"),
    ("SUP-001", "supplier", "Ceylon Lighting Distributors (Pvt) Ltd", "999000201", "No. 77, Baseline Road, Colombo 10", "VAT-registered supplier"),
    ("SUP-002", "supplier", "Lanka Fans & Appliances (Pvt) Ltd", "999000202", "No. 5, Kandy Road, Kelaniya", "VAT-registered supplier"),
    ("SUP-003", "supplier", "Colombo Office & Electrical Supplies", "999000203", "No. 210, Galle Road, Colombo 3", "VAT-registered supplier (goods + services)"),
    ("SUP-004", "supplier", "Wijaya Stationers", "", "No. 9, Havelock Road, Colombo 5", "NOT VAT-registered: no input VAT"),
    ("STF-001", "staff", "N. Perera (Sales Executive)", "", "", "Employee who receives a travel advance"),
]

PRODUCTS_GC001 = [
    ("LED-9W", "LED Bulb 9W", "physical", "FIFO", "Standard-rated (18 %)"),
    ("FAN-56", "Ceiling Fan 56 inch", "physical", "FIFO", "Standard-rated (18 %)"),
    ("LED-12W", "LED Bulb 12W (new item, no cost yet)", "physical", "FIFO", "Standard-rated (18 %)"),
]

LOCATIONS_GC001 = [("COL", "Colombo Main Store"), ("KDY", "Kandy Branch")]


def build_gc001() -> Company:
    co = Company("GC001", CHART_GC001)
    C = "Receipts from customers"
    S = "Payments to suppliers"
    X = "Payments for operating expenses"
    E = "Payments to and on behalf of employees"
    T = "Transfers between own cash accounts"

    def sale(eid, date, doc_no, party, location, lines, rules, summary, performed=None, payment=None,
             terms_days=30, key=None):
        """Credit tax invoice or POS sale. lines: [(product, qty, unit_price_c)]"""
        net = sum(q * p for _, q, p in lines)
        v = vat_on_net(net)
        total = net + v
        cogs = 0
        used_all = []
        for prod, q, p in lines:
            val, used = co.issue(eid, date, prod, location, q, "sale", doc_no)
            cogs += val
            used_all += [(prod, *u) for u in used]
        co.issues[doc_no] = used_all
        if payment is None:  # credit sale
            jl = [("1300", party, "D", total), ("4000", None, "C", net), ("2200", None, "C", v)]
            co.add_doc(Doc(doc_no, "invoice", "AR", party, date, net, v, total, eid))
        else:
            jl = []
            for acct, amt in payment:
                jl.append((acct, None, "D", amt, C if co.chart[acct][5] else None))
            assert sum(a for _, a in payment) == total
            jl += [("4000", None, "C", net), ("2200", None, "C", v)]
        co.post(eid, date, jl, f"{doc_no} {summary}")
        co.post(eid, date, [("5000", None, "D", cogs), ("5100", None, "C", cogs)], f"{doc_no} cost of goods sold (FIFO)")
        co.vat(eid, date, "output", doc_no, party, net, v, "Standard-rated supplies")
        co.ev(id=eid, performedOn=performed or date, date=date, type="sales_invoice" if payment is None else "pos_sale",
              summary=summary, rules=rules, outcome="posted",
              inputs=dict(document=doc_no, party=party, location=location, termsDays=terms_days if payment is None else 0,
                          lines=[dict(product=p, qty=str(q), unitPrice=up) for p, q, up in lines],
                          payment=[dict(account=a, amount=m) for a, m in payment] if payment else None,
                          vatRateBp=VAT_RATE_BP, operationKey=key or f"GC001-{eid}-{doc_no}"),
              computed=dict(net=net, vat=v, total=total, cogs=cogs))
        return net, v, total, cogs

    # ── April 2026 ──
    e = "E01"; dte = d("2026-04-01")
    co.post(e, dte, [("1000", None, "D", c("10,000"), "Opening balance (not a cash flow)"),
                     ("1100", None, "D", c("800,000"), "Opening balance (not a cash flow)"),
                     ("1101", None, "D", c("200,000"), "Opening balance (not a cash flow)"),
                     ("3000", None, "C", c("1,010,000"))], "Opening balances at 1 April 2026")
    co.ev(id=e, performedOn=dte, date=dte, type="opening_balances", summary="Opening balances: cash 10,000; Commercial Bank 800,000; Sampath Bank (custom account 1101) 200,000; equity 1,010,000",
          rules=["SL-09", "D3"], outcome="posted",
          inputs=dict(lines=[dict(account="1000", debit=c("10,000")), dict(account="1100", debit=c("800,000")),
                             dict(account="1101", debit=c("200,000")), dict(account="3000", credit=c("1,010,000"))],
                      createAccounts=[dict(code="1101", name="Sampath Bank (custom bank account)", role="bank")],
                      operationKey="GC001-E01-OPENING"))

    e = "E03"
    lid = co.receive(e, dte, "LED-9W", "COL", 100, c(250), "Opening stock")
    co.post(e, dte, [("5100", None, "D", c("25,000")), ("3000", None, "C", c("25,000"))], "Opening stock LED-9W 100 x 250.00")
    co.ev(id=e, performedOn=dte, date=dte, type="opening_stock", summary="Opening stock: 100 x LED-9W at 250.00, Colombo",
          rules=["SL-07", "SL-09"], outcome="posted",
          inputs=dict(product="LED-9W", location="COL", qty="100", unitCost=c(250), operationKey="GC001-E03-OPENSTOCK"),
          computed=dict(layer=lid, value=c("25,000")))

    e = "E02"; dte = d("2026-04-02")
    co.post(e, dte, [("1100", None, "D", c("50,000"), T), ("1101", None, "C", c("50,000"), T)], "Transfer Sampath -> Commercial")
    co.ev(id=e, performedOn=dte, date=dte, type="move_money", summary="Move 50,000 from Sampath Bank (1101) to Commercial Bank (1100)",
          rules=["D3"], outcome="posted", inputs=dict(fromAccount="1101", toAccount="1100", amount=c("50,000"), operationKey="GC001-E02-TRF"))

    e = "E04"; dte = d("2026-04-03")
    net = 200 * c(260); v = vat_on_net(net); tot = net + v
    lid = co.receive(e, dte, "LED-9W", "COL", 200, c(260), "BILL-0001")
    co.post(e, dte, [("5100", None, "D", net), ("2300", None, "D", v), ("2100", "SUP-001", "C", tot)], "BILL-0001 CLD/INV/4471")
    co.add_doc(Doc("BILL-0001", "bill", "AP", "SUP-001", dte, net, v, tot, e, ref="CLD/INV/4471"))
    co.vat(e, dte, "input", "BILL-0001", "SUP-001", net, v, "Input tax on purchases")
    co.ev(id=e, performedOn=dte, date=dte, type="purchase_bill", summary="Credit purchase from SUP-001: 200 x LED-9W at 260.00 + VAT 18 % (goods received with the bill)",
          rules=["SL-01", "SL-05", "SL-07", "BR-5"], outcome="posted",
          inputs=dict(document="BILL-0001", supplierInvoice="CLD/INV/4471", party="SUP-001", location="COL", termsDays=30,
                      lines=[dict(product="LED-9W", qty="200", unitPrice=c(260))], vatRateBp=VAT_RATE_BP, operationKey="GC001-E04-BILL-0001"),
          computed=dict(net=net, vat=v, total=tot, layer=lid))

    e = "E05"; dte = d("2026-04-06")
    lid_fan = co.receive(e, dte, "FAN-56", "COL", 50, c(1000), "GRN-0001")
    co.post(e, dte, [("5100", None, "D", c("50,000")), ("2150", None, "C", c("50,000"))], "GRN-0001 50 x FAN-56 at 1,000.00 (no bill yet)")
    co.ev(id=e, performedOn=dte, date=dte, type="goods_received_note", summary="GRN from SUP-002: 50 x FAN-56 at PO price 1,000.00, no bill yet",
          rules=["SL-07", "BR-5"], outcome="posted",
          inputs=dict(document="GRN-0001", party="SUP-002", location="COL", lines=[dict(product="FAN-56", qty="50", unitCost=c(1000))],
                      operationKey="GC001-E05-GRN-0001"), computed=dict(layer=lid_fan, value=c("50,000")))

    e = "E06"; dte = d("2026-04-10")
    net = 50 * c(1020); v = vat_on_net(net); tot = net + v
    layer = next(l for l in co.layers if l.layer_id == lid_fan)
    assert layer.qty == 50  # all still on hand -> whole price difference goes to inventory
    diff = net - 50 * c(1000)
    layer.unit_cost = c(1020)
    co.stock_moves.append(dict(event=e, date=dte, product="FAN-56", location="COL", layer=lid_fan, qty=0,
                               unit_cost=c(1020), value=diff, kind="price_adjustment", doc="BILL-0002"))
    co.post(e, dte, [("2150", None, "D", c("50,000")), ("5100", None, "D", diff), ("2300", None, "D", v),
                     ("2100", "SUP-002", "C", tot)], "BILL-0002 LFA/2026/0312 for GRN-0001")
    co.add_doc(Doc("BILL-0002", "bill", "AP", "SUP-002", dte, net, v, tot, e, ref="LFA/2026/0312", linked="GRN-0001"))
    co.vat(e, dte, "input", "BILL-0002", "SUP-002", net, v, "Input tax on purchases")
    co.ev(id=e, performedOn=dte, date=dte, type="purchase_bill", summary="Bill from SUP-002 for GRN-0001 at 1,020.00 (price 20.00 above GRN); all 50 fans still in stock",
          rules=["SL-01", "SL-05", "SL-07", "BR-5"], outcome="posted",
          inputs=dict(document="BILL-0002", supplierInvoice="LFA/2026/0312", party="SUP-002", grn="GRN-0001", termsDays=30,
                      lines=[dict(product="FAN-56", qty="50", unitPrice=c(1020))], vatRateBp=VAT_RATE_BP, operationKey="GC001-E06-BILL-0002"),
          computed=dict(net=net, vat=v, total=tot, priceDifferenceToInventory=diff))

    sale("E07", d("2026-04-12"), "INV-0001", "CUS-001", "COL", [("LED-9W", 150, c(400))], ["SL-01", "SL-02", "SL-04", "SL-07"],
         "Credit tax invoice to CUS-001: 150 x LED-9W at 400.00 + VAT 18 %")

    e = "E08"; dte = d("2026-04-20")
    co.post(e, dte, [("1100", None, "D", c("35,400"), C), ("1300", "CUS-001", "C", c("35,400"))], "RCPT-0001 from CUS-001")
    co.add_doc(Doc("RCPT-0001", "receipt", "AR", "CUS-001", dte, total=c("35,400"), event=e))
    co.allocate(e, dte, "RCPT-0001", "INV-0001", c("35,400"), "GC001-E08-RCPT-0001")
    co.ev(id=e, performedOn=dte, date=dte, type="customer_receipt", summary="Receipt 35,400.00 from CUS-001 into Commercial Bank, allocated to INV-0001",
          rules=["BR-1", "D6"], outcome="posted",
          inputs=dict(document="RCPT-0001", party="CUS-001", account="1100", amount=c("35,400"),
                      allocations=[dict(invoice="INV-0001", amount=c("35,400"))], operationKey="GC001-E08-RCPT-0001"))

    e = "E09"; dte = d("2026-04-24")
    net = 10 * c(400); v = vat_on_net(net); tot = net + v
    cost = co.restore(e, dte, "INV-0001", "LED-9W", "COL", 10, "CN-0001")
    co.post(e, dte, [("4100", None, "D", net), ("2200", None, "D", v), ("1300", "CUS-001", "C", tot)], "CN-0001 return against INV-0001")
    co.post(e, dte, [("5100", None, "D", cost), ("5000", None, "C", cost)], "CN-0001 returned stock back at issue cost")
    co.add_doc(Doc("CN-0001", "credit_note", "AR", "CUS-001", dte, net, v, tot, e, linked="INV-0001"))
    co.allocate(e, dte, "CN-0001", "INV-0001", tot, "GC001-E09-CN-0001")
    co.vat(e, dte, "output", "CN-0001", "CUS-001", -net, -v, "Credit notes issued")
    co.ev(id=e, performedOn=dte, date=dte, type="sales_return", summary="Credit note: CUS-001 returns 10 x LED-9W from INV-0001 (good condition, back to stock)",
          rules=["SL-06", "SL-07"], outcome="posted",
          inputs=dict(document="CN-0001", party="CUS-001", invoice="INV-0001", location="COL",
                      lines=[dict(product="LED-9W", qty="10", unitPrice=c(400))], operationKey="GC001-E09-CN-0001"),
          computed=dict(net=net, vat=v, total=tot, costRestored=cost))

    e = "E10"; dte = d("2026-04-27")
    goods = 20 * c(1050); freight = c("1,000"); net = goods + freight; v = vat_on_net(net); tot = net + v
    unit = net // 20
    assert unit * 20 == net
    lid = co.receive(e, dte, "FAN-56", "COL", 20, unit, "CPUR-0001")
    co.post(e, dte, [("5100", None, "D", net), ("2300", None, "D", v), ("1100", None, "C", tot, S)], "CPUR-0001 cash purchase incl. freight")
    co.vat(e, dte, "input", "CPUR-0001", "SUP-002", net, v, "Input tax on purchases")
    co.ev(id=e, performedOn=dte, date=dte, type="cash_purchase", summary="Cash purchase from SUP-002 paid from Commercial Bank: 20 x FAN-56 at 1,050.00 + freight 1,000.00 on the same tax invoice, + VAT",
          rules=["SL-05", "SL-07"], outcome="posted",
          inputs=dict(document="CPUR-0001", supplierInvoice="LFA/2026/0399", party="SUP-002", location="COL", paidFrom="1100",
                      lines=[dict(product="FAN-56", qty="20", unitPrice=c(1050)), dict(charge="freight_in", amount=freight, allocateBy="quantity")],
                      vatRateBp=VAT_RATE_BP, operationKey="GC001-E10-CPUR-0001"),
          computed=dict(net=net, vat=v, total=tot, unitCostIncludingFreight=unit, layer=lid))

    e = "E12"; dte = d("2026-04-29")
    val, used = co.issue(e, dte, "LED-9W", "COL", 5, "adjustment", "ADJ-0001")
    co.post(e, dte, [("6800", None, "D", val), ("5100", None, "C", val)], "ADJ-0001 5 x LED-9W damaged, written off")
    co.ev(id=e, performedOn=dte, date=dte, type="stock_adjustment", summary="Stock adjustment: 5 x LED-9W damaged in Colombo, written off at FIFO cost",
          rules=["SL-07", "SL-08"], outcome="posted",
          inputs=dict(document="ADJ-0001", location="COL", lines=[dict(product="LED-9W", qtyDelta="-5")], reason="Damaged",
                      expenseAccount="6800", operationKey="GC001-E12-ADJ-0001"), computed=dict(value=val, layers=used))

    e = "E13"; dte = d("2026-04-30")
    co.transfer(e, dte, "FAN-56", "COL", "KDY", 20, "TRF-0001")
    co.ev(id=e, performedOn=dte, date=dte, type="stock_transfer", summary="Transfer 20 x FAN-56 Colombo -> Kandy (no journal; FIFO layers move with the stock)",
          rules=["SL-07"], outcome="posted (no journal)",
          inputs=dict(document="TRF-0001", fromLocation="COL", toLocation="KDY", lines=[dict(product="FAN-56", qty="20")],
                      operationKey="GC001-E13-TRF-0001"))

    # ── May 2026 ──
    e = "E11"; dte = d("2026-05-04")
    goods = 30 * c(255); service = c("2,000"); net = goods + service; v = vat_on_net(net); tot = net + v
    lid = co.receive(e, dte, "LED-9W", "COL", 30, c(255), "BILL-0003")
    co.post(e, dte, [("5100", None, "D", goods), ("6800", None, "D", service), ("2300", None, "D", v),
                     ("2100", "SUP-003", "C", tot)], "BILL-0003 COES/7781 goods + service")
    co.add_doc(Doc("BILL-0003", "bill", "AP", "SUP-003", dte, net, v, tot, e, ref="COES/7781"))
    co.vat(e, dte, "input", "BILL-0003", "SUP-003", net, v, "Input tax on purchases")
    co.ev(id=e, performedOn=dte, date=dte, type="purchase_bill", summary="Mixed bill from SUP-003: 30 x LED-9W at 255.00 (stock) + showroom lighting repair 2,000.00 (service), + VAT on both",
          rules=["SL-05", "SL-07", "BR-5", "D18"], outcome="posted",
          inputs=dict(document="BILL-0003", supplierInvoice="COES/7781", party="SUP-003", location="COL", termsDays=30,
                      lines=[dict(product="LED-9W", qty="30", unitPrice=c(255)),
                             dict(service="Repair of showroom lighting", amount=service, expenseAccount="6800")],
                      vatRateBp=VAT_RATE_BP, operationKey="GC001-E11-BILL-0003"),
          computed=dict(net=net, vat=v, total=tot, layer=lid))

    # close April
    e = "E21"; dte = d("2026-05-05")
    co.locked_through = d("2026-04-30")
    co.closed.append(dict(event=e, period="2026-04", performedOn=dte))
    co.ev(id=e, performedOn=dte, date=d("2026-04-30"), type="close_period", summary="Close April 2026 (coreguard.lock_period); trial-balance fingerprint stored",
          rules=["D5", "BR-6"], outcome="closed", inputs=dict(period="2026-04", operationKey="GC001-E21-CLOSE-2026-04"))

    co.reject("E22", d("2026-05-06"), d("2026-04-28"), "simple_entry",
              "Back-dated expense 2,500.00 dated 28 April 2026, entered after April was closed",
              dict(direction="money_out", account="1100", category="6800", amount=c("2,500"), date="2026-04-28",
                   operationKey="GC001-E22-BACKDATED"),
              "Period 2026-04 is closed (COREGUARD G05). Nothing is posted.", ["D5"])

    sale("E14", d("2026-05-08"), "POS-0001", "CUS-POS", "KDY", [("FAN-56", 5, c(1600))], ["SL-01", "SL-02", "SL-07"],
         "POS sale at Kandy: 5 x FAN-56 at 1,600.00 + VAT, paid 4,440.00 cash + 5,000.00 card",
         payment=[("1000", c("4,440")), ("1200", c("5,000"))])

    e = "E15a"; dte = d("2026-05-10")
    gross = c("59,000"); av = vat_in_gross(gross); anet = gross - av
    co.post(e, dte, [("1100", None, "D", gross, C), ("2410", "CUS-002", "C", anet), ("2200", None, "C", av)], "ADV-0001 advance from CUS-002 (VAT at receipt)")
    co.add_doc(Doc("ADV-0001", "advance", "AR", "CUS-002", dte, anet, av, gross, e))
    co.vat(e, dte, "output", "ADV-0001", "CUS-002", anet, av, "Advance received (time of supply)")
    co.advances.append(dict(adv="ADV-0001", party="CUS-002", date=dte, gross=gross, vat=av, net=anet, event=e))
    co.adv_moves.append(dict(ref="ADV-0001", kind="customer_advance", account="2410", party="CUS-002", event=e, date=dte, gross=gross, vat=av, net=anet))
    co.ev(id=e, performedOn=dte, date=dte, type="customer_advance", summary="CUS-002 pays 59,000.00 in advance for 25 fans (no invoice yet). VAT-registered company: customer advance; output VAT 9,000.00 due at receipt",
          rules=["BR-3", "D10", "SL-03"], outcome="posted",
          inputs=dict(document="ADV-0001", party="CUS-002", account="1100", amount=gross, vatInclusive=True, vatRateBp=VAT_RATE_BP,
                      operationKey="GC001-E15a-ADV-0001"), computed=dict(net=anet, vat=av))

    e = "E16a"; dte = d("2026-05-12")
    co.post(e, dte, [("1360", "STF-001", "D", c("20,000")), ("1100", None, "C", c("20,000"), E)], "SADV-0001 travel advance to N. Perera")
    co.advances.append(dict(adv="SADV-0001", party="STF-001", date=dte, gross=c("20,000"), vat=0, net=c("20,000"), event=e))
    co.adv_moves.append(dict(ref="SADV-0001", kind="staff_advance", account="1360", party="STF-001", event=e, date=dte, gross=c("20,000"), vat=0, net=c("20,000")))
    co.ev(id=e, performedOn=dte, date=dte, type="staff_advance", summary="Travel advance 20,000.00 to STF-001 from Commercial Bank",
          rules=["D11"], outcome="posted", inputs=dict(document="SADV-0001", party="STF-001", account="1100", amount=c("20,000"),
                                                   operationKey="GC001-E16a-SADV-0001"))

    e = "E17"; dte = d("2026-05-14")
    co.post(e, dte, [("6500", None, "D", c("3,250")), ("1000", None, "C", c("3,250"), X)], "Stationery from Wijaya Stationers (not VAT-registered)")
    co.ev(id=e, performedOn=dte, date=dte, type="simple_entry", summary="Simple Entry money out: stationery 3,250.00 paid in cash to SUP-004 (not VAT-registered, so no input VAT)",
          rules=["SL-05"], outcome="posted", inputs=dict(direction="money_out", account="1000", category="6500", amount=c("3,250"),
                                                     party="SUP-004", operationKey="GC001-E17-SE-0001"))

    e = "E18a"; dte = d("2026-05-15")
    ent = co.post(e, dte, [("6000", None, "D", c("8,000")), ("1100", None, "C", c("8,000"), X)], "Marketing 8,000 (entered in error)")
    co.ev(id=e, performedOn=dte, date=dte, type="simple_entry", summary="Simple Entry money out 8,000.00 'Marketing' from Commercial Bank: entered in error (no such payment)",
          rules=["D2"], outcome="posted", inputs=dict(direction="money_out", account="1100", category="6000", amount=c("8,000"),
                                                  operationKey="GC001-E18a-SE-0002"))
    e = "E18b"; dte = d("2026-05-16")
    co.post(e, dte, [("1100", None, "D", c("8,000"), X), ("6000", None, "C", c("8,000"))], "Reversal of E18a")
    co.ev(id=e, performedOn=dte, date=dte, type="reversal", summary="Reverse E18a (reversal entry; the original is never edited or deleted)",
          rules=["D2", "D7"], outcome="posted", inputs=dict(reverses="E18a", reason="Entered in error", operationKey="GC001-E18b-REV"))

    e = "E15b"
    sale(e, d("2026-05-20"), "INV-0002", "CUS-002", "COL", [("FAN-56", 25, c(2000))], ["SL-01", "SL-03", "SL-07"],
         "Credit tax invoice to CUS-002: 25 x FAN-56 at 2,000.00 + VAT (the order the advance was for)")
    e = "E15c"; dte = d("2026-05-20")
    adv = co.docs["ADV-0001"]
    co.post(e, dte, [("2410", "CUS-002", "D", adv.net), ("2200", None, "D", adv.vat), ("1300", "CUS-002", "C", adv.total)],
            "Apply ADV-0001 to INV-0002; VAT already accounted at receipt")
    co.allocate(e, dte, "ADV-0001", "INV-0002", adv.total, "GC001-E15c-APPLY")
    co.adv_moves.append(dict(ref="ADV-0001", kind="customer_advance", account="2410", party="CUS-002", event=e, date=dte, gross=-adv.total, vat=-adv.vat, net=-adv.net))
    co.vat(e, dte, "output", "ADV-0001/INV-0002", "CUS-002", -adv.net, -adv.vat, "Less: VAT already declared on advances")
    co.ev(id=e, performedOn=dte, date=dte, type="apply_advance", summary="Apply advance ADV-0001 (59,000.00) to INV-0002; remove the VAT already declared at receipt so it is not counted twice",
          rules=["BR-3", "SL-03"], outcome="posted",
          inputs=dict(advance="ADV-0001", invoice="INV-0002", amount=adv.total, operationKey="GC001-E15c-APPLY"))

    e = "E16b"; dte = d("2026-05-22")
    co.post(e, dte, [("6400", None, "D", c("16,500")), ("1000", None, "D", c("3,500"), E), ("1360", "STF-001", "C", c("20,000"))],
            "Settle SADV-0001: travel 16,500 + cash returned 3,500")
    co.adv_moves.append(dict(ref="SADV-0001", kind="staff_advance", account="1360", party="STF-001", event=e, date=dte, gross=-c("20,000"), vat=0, net=-c("20,000")))
    co.ev(id=e, performedOn=dte, date=dte, type="staff_advance_settlement", summary="STF-001 settles the advance: travel bills 16,500.00 (bus, meals, lodging; no tax invoices, so no input VAT) and returns 3,500.00 cash",
          rules=["D11", "SL-05"], outcome="posted",
          inputs=dict(advance="SADV-0001", party="STF-001", expenses=[dict(account="6400", amount=c("16,500"))],
                      cashReturned=dict(account="1000", amount=c("3,500")), operationKey="GC001-E16b-SETTLE"))

    e = "E20"; dte = d("2026-05-25")
    co.post(e, dte, [("2100", "SUP-001", "D", c("30,000")), ("1100", None, "C", c("30,000"), S)], "PAY-0001 to SUP-001")
    co.add_doc(Doc("PAY-0001", "payment", "AP", "SUP-001", dte, total=c("30,000"), event=e))
    co.allocate(e, dte, "PAY-0001", "BILL-0001", c("30,000"), "GC001-E20-PAY-0001")
    co.ev(id=e, performedOn=dte, date=dte, type="supplier_payment", summary="Part payment 30,000.00 to SUP-001 against BILL-0001",
          rules=["BR-1"], outcome="posted", inputs=dict(document="PAY-0001", party="SUP-001", account="1100", amount=c("30,000"),
                                                    allocations=[dict(bill="BILL-0001", amount=c("30,000"))], operationKey="GC001-E20-PAY-0001"))

    co.reject("E23", d("2026-05-26"), d("2026-05-26"), "pos_sale",
              "POS sale of 2 x LED-12W at 600.00: product has no cost and no stock",
              dict(location="COL", lines=[dict(product="LED-12W", qty="2", unitPrice=c(600))], payment=[dict(account="1000", amount=c("1,416"))],
                   operationKey="GC001-E23-POS-ZERO"),
              "Set a cost for this product before selling it (D17 / BR-4). Nothing is posted.", ["D17", "BR-4"])

    e = "E24"; dte = d("2026-05-28")
    # purchase return: units leave from the BILL-0001 layer (L02) at 260.00
    l02 = next(l for l in co.layers if l.source == "BILL-0001")
    l02.qty -= 20
    co.stock_moves.append(dict(event=e, date=dte, product="LED-9W", location="COL", layer=l02.layer_id, qty=-20,
                               unit_cost=c(260), value=-20 * c(260), kind="purchase_return", doc="DN-0001"))
    net = 20 * c(260); v = vat_on_net(net); tot = net + v
    co.post(e, dte, [("2100", "SUP-001", "D", tot), ("5100", None, "C", net), ("2300", None, "C", v)], "DN-0001 return to SUP-001 against BILL-0001")
    co.add_doc(Doc("DN-0001", "debit_note", "AP", "SUP-001", dte, net, v, tot, e, linked="BILL-0001"))
    co.allocate(e, dte, "DN-0001", "BILL-0001", tot, "GC001-E24-DN-0001")
    co.vat(e, dte, "input", "DN-0001", "SUP-001", -net, -v, "Purchase returns (supplier credit notes)")
    co.ev(id=e, performedOn=dte, date=dte, type="purchase_return", summary="Return 20 x LED-9W to SUP-001 against BILL-0001 at the billed price 260.00; supplier issues a credit note",
          rules=["SL-06", "SL-07"], outcome="posted",
          inputs=dict(document="DN-0001", party="SUP-001", bill="BILL-0001", supplierCreditNote="CLD/CN/0088", location="COL",
                      lines=[dict(product="LED-9W", qty="20", unitPrice=c(260))], operationKey="GC001-E24-DN-0001"),
          computed=dict(net=net, vat=v, total=tot, layer=l02.layer_id))

    e = "E19a"; dte = d("2026-05-31")
    mdr = c("125")
    co.post(e, dte, [("1100", None, "D", c("5,000") - mdr, C), ("6600", None, "D", mdr), ("1200", None, "C", c("5,000"))],
            "Card batch 08-May settled, MDR 2.5 %")
    co.ev(id=e, performedOn=dte, date=dte, type="bank_reconciliation", summary="Bank reconciliation: card batch of 5,000.00 (POS-0001) credited 4,875.00; merchant fee 125.00 (2.5 %) recorded as bank charges",
          rules=["SL-11"], outcome="posted",
          inputs=dict(bankAccount="1100", statementLine=dict(date="2026-05-31", amount=c("4,875"), text="CARD SETTLEMENT 08MAY"),
                      match=dict(clearingAccount="1200", gross=c("5,000"), fee=mdr, feeAccount="6600"), operationKey="GC001-E19a-RECON-1"))
    e = "E19b"
    co.post(e, dte, [("6600", None, "D", c("750")), ("1100", None, "C", c("750"), X)], "Monthly account fee May")
    co.ev(id=e, performedOn=dte, date=dte, type="bank_reconciliation", summary="Bank reconciliation: monthly account fee 750.00 found on the statement, recorded from the workbench",
          rules=["SL-11"], outcome="posted",
          inputs=dict(bankAccount="1100", statementLine=dict(date="2026-05-31", amount=-c("750"), text="ACCOUNT FEE MAY"),
                      create=dict(account="6600", amount=c("750")), operationKey="GC001-E19b-RECON-2"))

    # ── June 2026 ──
    e = "E27"; dte = d("2026-06-02")
    net = 100 * c(265); v = vat_on_net(net); tot = net + v
    lid = co.receive(e, dte, "LED-9W", "COL", 100, c(265), "BILL-0004")
    co.post(e, dte, [("5100", None, "D", net), ("2300", None, "D", v), ("2100", "SUP-001", "C", tot)], "BILL-0004 CLD/INV/4620")
    co.add_doc(Doc("BILL-0004", "bill", "AP", "SUP-001", dte, net, v, tot, e, ref="CLD/INV/4620"))
    co.vat(e, dte, "input", "BILL-0004", "SUP-001", net, v, "Input tax on purchases")
    co.ev(id=e, performedOn=dte, date=dte, type="purchase_bill", summary="Credit purchase from SUP-001: 100 x LED-9W at 265.00 + VAT",
          rules=["SL-05", "SL-07"], outcome="posted",
          inputs=dict(document="BILL-0004", supplierInvoice="CLD/INV/4620", party="SUP-001", location="COL", termsDays=30,
                      lines=[dict(product="LED-9W", qty="100", unitPrice=c(265))], vatRateBp=VAT_RATE_BP, operationKey="GC001-E27-BILL-0004"),
          computed=dict(net=net, vat=v, total=tot, layer=lid))

    sale("E28", d("2026-06-05"), "INV-0003", "CUS-003", "COL", [("LED-9W", 150, c(400))], ["SL-01", "SL-07"],
         "Credit tax invoice to CUS-003: 150 x LED-9W at 400.00 + VAT")
    sale("E29", d("2026-06-08"), "INV-0004", "CUS-001", "COL", [("FAN-56", 20, c(2000)), ("LED-9W", 75, c(400))], ["SL-01", "SL-07"],
         "Credit tax invoice to CUS-001: 20 x FAN-56 at 2,000.00 + 75 x LED-9W at 400.00 + VAT")

    co.reject("E25a", d("2026-06-10"), d("2026-06-10"), "customer_receipt",
              "CUS-004 (parent) pays 70,800.00 for CUS-003's INV-0003, entered WITHOUT third-party details",
              dict(document="RCPT-0002", payer="CUS-004", account="1100", amount=c("70,800"),
                   allocations=[dict(invoice="INV-0003", amount=c("70,800"))], operationKey="GC001-E25a-RCPT-X"),
              "Payer differs from the invoice's customer: record it as a third-party payment (payer, reason, reference) (BR-2 / D9). Nothing is posted.",
              ["BR-2", "D9", "SL-10"])

    e = "E25b"; dte = d("2026-06-10")
    tp = dict(reason="parent_company", reference="NH/PAY/2026/014", note="Parent company settles its subsidiary's invoice",
              attachmentRequired=False)
    co.post(e, dte, [("1100", None, "D", c("70,800"), C), ("1300", "CUS-003", "C", c("70,800"))], "RCPT-0002 from CUS-004 on behalf of CUS-003")
    co.add_doc(Doc("RCPT-0002", "receipt", "AR", "CUS-003", dte, total=c("70,800"), event=e, payer="CUS-004", third_party=tp))
    co.allocate(e, dte, "RCPT-0002", "INV-0003", c("70,800"), "GC001-E25b-RCPT-0002")
    co.ev(id=e, performedOn=dte, date=dte, type="customer_receipt", summary="Same payment entered as a third-party payment (reason: parent company; ref NH/PAY/2026/014). Invoice stays in CUS-003's name; CUS-004's balance does not change",
          rules=["BR-2", "D9", "D11", "SL-10"], outcome="posted",
          inputs=dict(document="RCPT-0002", payer="CUS-004", debtor="CUS-003", account="1100", amount=c("70,800"), thirdParty=tp,
                      allocations=[dict(invoice="INV-0003", amount=c("70,800"))], operationKey="GC001-E25b-RCPT-0002"))

    e = "E25c1"; dte = d("2026-06-12")
    net = 5 * c(400); v = vat_on_net(net); tot = net + v
    cost = co.restore(e, dte, "INV-0003", "LED-9W", "COL", 5, "CN-0002")
    co.post(e, dte, [("4100", None, "D", net), ("2200", None, "D", v), ("1300", "CUS-003", "C", tot)], "CN-0002 return against INV-0003")
    co.post(e, dte, [("5100", None, "D", cost), ("5000", None, "C", cost)], "CN-0002 returned stock back at issue cost")
    co.add_doc(Doc("CN-0002", "credit_note", "AR", "CUS-003", dte, net, v, tot, e, linked="INV-0003"))
    co.vat(e, dte, "output", "CN-0002", "CUS-003", -net, -v, "Credit notes issued")
    co.ev(id=e, performedOn=dte, date=dte, type="sales_return", summary="CUS-003 returns 5 x LED-9W from INV-0003 (already paid by the parent): credit note 2,360.00 leaves a credit balance",
          rules=["SL-06", "SL-07"], outcome="posted",
          inputs=dict(document="CN-0002", party="CUS-003", invoice="INV-0003", location="COL",
                      lines=[dict(product="LED-9W", qty="5", unitPrice=c(400))], operationKey="GC001-E25c1-CN-0002"),
          computed=dict(net=net, vat=v, total=tot, costRestored=cost))

    co.reject("E25c2", d("2026-06-14"), d("2026-06-14"), "customer_refund",
              "Refund the 2,360.00 credit to CUS-003 (not the payer), no owner/admin override",
              dict(creditNote="CN-0002", payee="CUS-003", account="1100", amount=c("2,360"), operationKey="GC001-E25c2-RFND-X"),
              "The money came from CUS-004: refund the payer, or get an owner/admin override with reason and attachment (BR-2). Nothing is posted.",
              ["BR-2", "D9", "SL-10"])

    e = "E25c3"; dte = d("2026-06-14")
    co.post(e, dte, [("1300", "CUS-003", "D", c("2,360")), ("1100", None, "C", c("2,360"), C)], "RFND-0001 to payer CUS-004 for CN-0002")
    co.add_doc(Doc("RFND-0001", "refund", "AR", "CUS-003", dte, total=c("2,360"), event=e, payer="CUS-004"))
    co.allocate(e, dte, "RFND-0001", "CN-0002", c("2,360"), "GC001-E25c3-RFND-0001")
    co.ev(id=e, performedOn=dte, date=dte, type="customer_refund", summary="Refund 2,360.00 to the payer CUS-004 (from Commercial Bank); clears CUS-003's credit",
          rules=["BR-2", "D9", "SL-10"], outcome="posted",
          inputs=dict(document="RFND-0001", creditNote="CN-0002", debtor="CUS-003", payee="CUS-004", account="1100",
                      amount=c("2,360"), operationKey="GC001-E25c3-RFND-0001"))

    e = "E25d1"; dte = d("2026-06-15")
    co.post(e, dte, [("1100", None, "D", c("70,800"), C), ("1300", "CUS-001", "C", c("70,800"))], "RCPT-0003 from CUS-001")
    co.add_doc(Doc("RCPT-0003", "receipt", "AR", "CUS-001", dte, total=c("70,800"), event=e))
    co.allocate(e, dte, "RCPT-0003", "INV-0004", c("40,000"), "GC001-E25d1-ALLOC-1")
    co.ev(id=e, performedOn=dte, date=dte, type="customer_receipt", summary="CUS-001 pays 70,800.00; first allocation 40,000.00 to INV-0004 (82,600.00)",
          rules=["BR-1", "D8"], outcome="posted",
          inputs=dict(document="RCPT-0003", party="CUS-001", account="1100", amount=c("70,800"),
                      allocations=[dict(invoice="INV-0004", amount=c("40,000"))], operationKey="GC001-E25d1-RCPT-0003"))
    e = "E25d2"
    co.allocate(e, dte, "RCPT-0003", "INV-0004", c("30,800"), "GC001-E25d2-ALLOC-2")
    co.ev(id=e, performedOn=dte, date=dte, type="allocation", summary="Second allocation 30,800.00 from RCPT-0003 to INV-0004 (separate operation; no journal)",
          rules=["BR-1", "D8"], outcome="posted (no journal)",
          inputs=dict(receipt="RCPT-0003", invoice="INV-0004", amount=c("30,800"), operationKey="GC001-E25d2-ALLOC-2"))
    co.reject("E25d3", dte, dte, "allocation",
              "Third allocation 1,000.00 from RCPT-0003 to INV-0004 (invoice still has 11,800.00 open, but the receipt is fully used)",
              dict(receipt="RCPT-0003", invoice="INV-0004", amount=c("1,000"), operationKey="GC001-E25d3-ALLOC-3"),
              "Allocations from RCPT-0003 would exceed the receipt (70,800.00) (BR-1 / D8). Nothing is posted.", ["BR-1", "D8"])

    co.reject("E25e1", d("2026-06-16"), d("2026-06-16"), "customer_receipt",
              "CUS-005 sends 23,600.00 and has no invoice; entered as an ordinary receipt on account",
              dict(party="CUS-005", account="1100", amount=c("23,600"), allocations=[], operationKey="GC001-E25e1-RCPT-X"),
              "VAT-registered company: money received before an invoice is a customer advance (BR-3 / D10). Nothing is posted.",
              ["BR-3", "D10", "SL-03"])
    e = "E25e2"; dte = d("2026-06-16")
    gross = c("23,600"); av = vat_in_gross(gross); anet = gross - av
    co.post(e, dte, [("1100", None, "D", gross, C), ("2410", "CUS-005", "C", anet), ("2200", None, "C", av)], "ADV-0002 advance from CUS-005 (VAT at receipt)")
    co.add_doc(Doc("ADV-0002", "advance", "AR", "CUS-005", dte, anet, av, gross, e))
    co.vat(e, dte, "output", "ADV-0002", "CUS-005", anet, av, "Advance received (time of supply)")
    co.advances.append(dict(adv="ADV-0002", party="CUS-005", date=dte, gross=gross, vat=av, net=anet, event=e))
    co.adv_moves.append(dict(ref="ADV-0002", kind="customer_advance", account="2410", party="CUS-005", event=e, date=dte, gross=gross, vat=av, net=anet))
    co.ev(id=e, performedOn=dte, date=dte, type="customer_advance", summary="Same money recorded as customer advance ADV-0002: output VAT 3,600.00 at receipt; still open on 30 June",
          rules=["BR-3", "D10", "SL-03"], outcome="posted",
          inputs=dict(document="ADV-0002", party="CUS-005", account="1100", amount=gross, vatInclusive=True, vatRateBp=VAT_RATE_BP,
                      operationKey="GC001-E25e2-ADV-0002"), computed=dict(net=anet, vat=av))

    sale("E30", d("2026-06-18"), "POS-0002", "CUS-POS", "COL", [("LED-9W", 3, c("333.33"))], ["SL-01", "SL-02", "SL-07"],
         "POS promo sale at Colombo: 3 x LED-9W at 333.33 (net 999.99; VAT 179.9982 rounds to 180.00), paid in cash",
         payment=[("1000", c("1,179.99"))])

    e = "E26a"; dte = d("2026-06-20")
    key = "GC001-E26-RCPT-0004-7f3a9c1e2b4d"
    co.post(e, dte, [("1100", None, "D", c("20,000"), C), ("1300", "CUS-001", "C", c("20,000"))], "RCPT-0004 from CUS-001")
    co.add_doc(Doc("RCPT-0004", "receipt", "AR", "CUS-001", dte, total=c("20,000"), event=e))
    co.allocate(e, dte, "RCPT-0004", "INV-0001", c("20,000"), key)
    rc_inputs = dict(document="RCPT-0004", party="CUS-001", account="1100", amount=c("20,000"),
                     allocations=[dict(invoice="INV-0001", amount=c("20,000"))], operationKey=key)
    co.ev(id=e, performedOn=dte, date=dte, type="customer_receipt", summary="Receipt 20,000.00 from CUS-001 for INV-0001, operation key " + key,
          rules=["D6", "BR-1"], outcome="posted", inputs=rc_inputs)
    co.ev(id="E26b", performedOn=dte, date=dte, type="customer_receipt", summary="The same request sent again (network retry) with the same key",
          rules=["D6"], outcome="no new posting (returns E26a's result)", inputs=dict(rc_inputs))
    co.reject("E26c", dte, dte, "customer_receipt", "The same receipt sent with no operation key",
              dict({k: v for k, v in rc_inputs.items() if k != "operationKey"}, operationKey=None),
              "Operation key is required for financial actions (D6). Nothing is posted.", ["D6"])

    e = "E31"; dte = d("2026-06-25")
    co.post(e, dte, [("2100", "SUP-002", "D", c("60,180")), ("1100", None, "C", c("60,180"), S)], "PAY-0002 to SUP-002")
    co.add_doc(Doc("PAY-0002", "payment", "AP", "SUP-002", dte, total=c("60,180"), event=e))
    co.allocate(e, dte, "PAY-0002", "BILL-0002", c("60,180"), "GC001-E31-PAY-0002")
    co.ev(id=e, performedOn=dte, date=dte, type="supplier_payment", summary="Pay SUP-002 in full for BILL-0002 (60,180.00)",
          rules=["BR-1"], outcome="posted", inputs=dict(document="PAY-0002", party="SUP-002", account="1100", amount=c("60,180"),
                                                    allocations=[dict(bill="BILL-0002", amount=c("60,180"))], operationKey="GC001-E31-PAY-0002"))
    for ev in co.events:
        inp = ev.get("inputs", {}); comp = ev.get("computed", {})
        if ev["outcome"] == "rejected" or "net" not in comp or ev["type"] == "customer_advance":
            continue
        for ln in inp.get("lines", []):
            if "product" in ln:
                desc, q, up = ln["product"], int(ln["qty"]), ln.get("unitPrice", ln.get("unitCost"))
            elif "charge" in ln:
                desc, q, up = "Freight-in", 1, ln["amount"]
            else:
                desc, q, up = "Service: " + ln["service"], 1, ln["amount"]
            co.doc_lines.append(dict(doc=inp["document"], event=ev["id"], desc=desc, qty=q, price=up, net=q * up, cat="std"))
    return co


# ═════════════════════════════════════ GC-002 ═════════════════════════════════════

def build_gc002() -> Company:
    co = Company("GC002", CHART_GC002)
    C = "Receipts from customers"; X = "Payments for operating expenses"; O = "Owner drawings"; T = "Transfers between own cash accounts"

    def se(eid, date, direction, acct, cat, amount, summary, cf, performed=None, rules=None):
        a = c(amount)
        if direction == "money_in":
            co.post(eid, d(date), [(acct, None, "D", a, cf), (cat, None, "C", a)], summary)
        else:
            co.post(eid, d(date), [(cat, None, "D", a), (acct, None, "C", a, cf)], summary)
        co.ev(id=eid, performedOn=d(performed or date), date=d(date), type="simple_entry", summary=summary,
              rules=rules or [], outcome="posted",
              inputs=dict(direction=direction, account=acct, category=cat, amount=a, operationKey=f"GC002-{eid}"))

    co.post("S01", d("2026-04-01"), [("1000", None, "D", c("15,000"), "Opening balance (not a cash flow)"),
                                     ("1100", None, "D", c("120,000"), "Opening balance (not a cash flow)"),
                                     ("3000", None, "C", c("135,000"))], "Opening balances")
    co.ev(id="S01", performedOn=d("2026-04-01"), date=d("2026-04-01"), type="opening_balances",
          summary="Opening balances: cash 15,000; bank 120,000; owner's capital 135,000", rules=["SL-09"], outcome="posted",
          inputs=dict(lines=[dict(account="1000", debit=c("15,000")), dict(account="1100", debit=c("120,000")),
                             dict(account="3000", credit=c("135,000"))], operationKey="GC002-S01"))
    se("S02", "2026-04-03", "money_in", "1100", "4000", "18,500", "Tailoring income received by bank transfer", C)
    se("S03", "2026-04-05", "money_out", "1000", "5000", "6,200", "Fabric and thread bought for cash (expensed; no stock tracking)", X)
    co.post("S04", d("2026-04-08"), [("1000", None, "D", c("10,000"), T), ("1100", None, "C", c("10,000"), T)], "Cash withdrawn from bank")
    co.ev(id="S04", performedOn=d("2026-04-08"), date=d("2026-04-08"), type="move_money", summary="Move money: withdraw 10,000 from bank to cash",
          rules=[], outcome="posted", inputs=dict(fromAccount="1100", toAccount="1000", amount=c("10,000"), operationKey="GC002-S04"))
    se("S05", "2026-04-10", "money_out", "1100", "6100", "25,000", "Shop rent for April paid from bank", X)
    se("S06", "2026-04-15", "money_in", "1000", "4000", "22,750", "Cash tailoring income", C)
    co.post("S07", d("2026-04-20"), [("3100", None, "D", c("12,000")), ("1000", None, "C", c("12,000"), O)], "Owner drawings in cash")
    co.ev(id="S07", performedOn=d("2026-04-20"), date=d("2026-04-20"), type="owner_drawings", summary="Owner takes 12,000 cash for personal use",
          rules=[], outcome="posted", inputs=dict(account="1000", amount=c("12,000"), operationKey="GC002-S07"))
    se("S08a", "2026-04-22", "money_out", "1100", "6200", "43,800", "Electricity entered as 43,800 (typing error; real bill 4,380)", X, rules=["D2"])
    co.post("S08b", d("2026-04-22"), [("1100", None, "D", c("43,800"), X), ("6200", None, "C", c("43,800"))], "Reversal of S08a")
    co.ev(id="S08b", performedOn=d("2026-04-22"), date=d("2026-04-22"), type="reversal", summary="Reverse S08a",
          rules=["D2", "D7"], outcome="posted", inputs=dict(reverses="S08a", reason="Typing error", operationKey="GC002-S08b"))
    se("S08c", "2026-04-22", "money_out", "1100", "6200", "4,380", "Electricity for April, correct amount", X)

    co.locked_through = d("2026-04-30")
    co.ev(id="S09", performedOn=d("2026-05-02"), date=d("2026-04-30"), type="close_period", summary="Close April 2026",
          rules=["D5"], outcome="closed", inputs=dict(period="2026-04", operationKey="GC002-S09"))
    co.locked_through = None
    co.ev(id="S10", performedOn=d("2026-05-03"), date=d("2026-04-30"), type="reopen_period",
          summary="Reopen April 2026, reason: 'April bank charge found on the bank statement' (logged)",
          rules=["D5", "BR-6"], outcome="reopened", inputs=dict(period="2026-04", reason="April bank charge found on the bank statement",
                                                           operationKey="GC002-S10"))
    se("S11", "2026-04-30", "money_out", "1100", "6600", "250", "April bank charge (posted after reopening)", X, performed="2026-05-03")
    co.locked_through = d("2026-04-30")
    co.ev(id="S12", performedOn=d("2026-05-03"), date=d("2026-04-30"), type="close_period", summary="Close April 2026 again (new fingerprint)",
          rules=["D5"], outcome="closed", inputs=dict(period="2026-04", operationKey="GC002-S12"))

    se("S13", "2026-05-05", "money_in", "1100", "4000", "31,400", "Tailoring income by bank transfer", C)
    se("S14", "2026-05-10", "money_out", "1100", "6100", "25,000", "Shop rent for May", X)
    se("S15", "2026-05-12", "money_out", "1000", "6800", "3,500", "Sewing machine repair, cash", X)
    se("S16", "2026-05-18", "money_in", "1000", "4000", "14,600", "Cash tailoring income", C)
    co.post("S17", d("2026-05-25"), [("3100", None, "D", c("15,000")), ("1100", None, "C", c("15,000"), O)], "Owner drawings from bank")
    co.ev(id="S17", performedOn=d("2026-05-25"), date=d("2026-05-25"), type="owner_drawings", summary="Owner takes 15,000 from bank",
          rules=[], outcome="posted", inputs=dict(account="1100", amount=c("15,000"), operationKey="GC002-S17"))
    co.post("S18", d("2026-05-28"), [("1100", None, "D", c("20,000"), T), ("1000", None, "C", c("20,000"), T)], "Cash deposited to bank")
    co.ev(id="S18", performedOn=d("2026-05-28"), date=d("2026-05-28"), type="move_money", summary="Move money: deposit 20,000 cash into bank",
          rules=[], outcome="posted", inputs=dict(fromAccount="1000", toAccount="1100", amount=c("20,000"), operationKey="GC002-S18"))
    se("S19", "2026-05-31", "money_out", "1100", "6200", "4,920", "Electricity for May", X)
    co.locked_through = d("2026-05-31")
    co.ev(id="S20", performedOn=d("2026-06-01"), date=d("2026-05-31"), type="close_period", summary="Close May 2026",
          rules=["D5"], outcome="closed", inputs=dict(period="2026-05", operationKey="GC002-S20"))
    co.reject("S21", d("2026-06-02"), d("2026-05-20"), "simple_entry", "Back-dated money out 1,200 dated 20 May 2026 after May was closed",
              dict(direction="money_out", account="1000", category="6800", amount=c("1,200"), date="2026-05-20", operationKey="GC002-S21"),
              "Period 2026-05 is closed (COREGUARD G05). Nothing is posted.", ["D5"])
    return co


if __name__ == "__main__":
    g1 = build_gc001(); g2 = build_gc002()
    for co in (g1, g2):
        tb = defaultdict(int)
        for l in co.lines:
            tb[l.account] += l.debit - l.credit
        print(co.code, "TB sum", sum(tb.values()), {k: v / 100 for k, v in sorted(tb.items())})
