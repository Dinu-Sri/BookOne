"""Shared bits for GC-003+ specs."""
import datetime as dt

from model import c, d, vat_on_net, vat_in_gross  # noqa: F401
from lib import Biz, adv_move, pct, OPEN, C_REC, C_SUP, C_EXP, C_EMP, C_TAX, C_TRF, C_PPE, C_CAP, C_LOAN, C_DRAW  # noqa: F401
from spec_gc001_002 import SL_COMMON, OUT_COMMON, VAT_RATE  # noqa: F401

D = dt.date
Q1_SNAPS = [D(2026, 4, 30), D(2026, 5, 31), D(2026, 6, 30)]
Q1_MS = [D(2026, 4, 1), D(2026, 5, 1), D(2026, 6, 1)]


def A(code, name, typ, side=None, cash=False):
    side = side or ("debit" if typ in ("asset", "expense") else "credit")
    return (code, name, typ, side, "", cash)


# BookOne default accounts (packages/accounting/src/chart-of-accounts.ts)
DEF = {
    "1000": A("1000", "Cash on Hand", "asset", cash=True),
    "1100": A("1100", "Commercial Bank", "asset", cash=True),
    "1200": A("1200", "Card Clearing", "asset"),
    "1300": A("1300", "Accounts Receivable", "asset"),
    "1350": A("1350", "Supplier Advances", "asset"),
    "1360": A("1360", "Staff Advances", "asset"),
    "2100": A("2100", "Accounts Payable", "liability"),
    "2150": A("2150", "Goods Received Not Invoiced", "liability"),
    "2200": A("2200", "Output VAT", "liability"),
    "2300": A("2300", "Input VAT", "asset"),
    "2400": A("2400", "Customer deposits", "liability"),
    "2410": A("2410", "Customer Advances", "liability"),
    "3000": A("3000", "Owner Equity", "equity"),
    "3100": A("3100", "Owner Drawings", "equity", "debit"),
    "4000": A("4000", "Sales Revenue", "revenue"),
    "4100": A("4100", "Sales Returns", "revenue", "debit"),
    "4300": A("4300", "Other Income", "revenue"),
    "4400": A("4400", "Rental income", "revenue"),
    "4450": A("4450", "Damage and hire charges", "revenue"),
    "5000": A("5000", "Cost of Goods Sold", "expense"),
    "5100": A("5100", "Inventory", "asset"),
    "5150": A("5150", "Rental fleet write-off", "expense"),
    "6000": A("6000", "Marketing Expense", "expense"),
    "6100": A("6100", "Rent Expense", "expense"),
    "6200": A("6200", "Utilities Expense", "expense"),
    "6300": A("6300", "Salaries Expense", "expense"),
    "6400": A("6400", "Travel Expense", "expense"),
    "6500": A("6500", "Office Supplies Expense", "expense"),
    "6600": A("6600", "Bank Charges", "expense"),
    "6700": A("6700", "Insurance Expense", "expense"),
    "6800": A("6800", "General Expense", "expense"),
    "6900": A("6900", "Loan Interest", "expense"),
}


def chart(*codes, custom=()):
    out = [DEF[x] for x in codes]
    out += list(custom)
    return out


def base_spec(**kw):
    s = dict(fy_start=D(2026, 4, 1), snapshots=Q1_SNAPS, month_starts=Q1_MS, opening_events=["E01"], noncash=[], gaps=[],
             inventory_accounts=["5100"], workings=[], rates=[VAT_RATE], vat_registered=True)
    s.update(kw)
    s["custom_accounts"] = {a[0] for a in s["chart"] if a[0] not in DEF or DEF[a[0]][1] != a[1]}
    return s
