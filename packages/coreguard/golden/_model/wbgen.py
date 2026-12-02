"""Generic CA-review workbook generator: one workbook per golden company."""
from __future__ import annotations

import datetime as dt
import re

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as L
from openpyxl.worksheet.datavalidation import DataValidation

F = "Arial"
BLUE = Font(name=F, size=10, color="0000FF")
BLACK = Font(name=F, size=10)
GREEN = Font(name=F, size=10, color="008000")
HDR = Font(name=F, size=10, bold=True, color="FFFFFF")
TITLE = Font(name=F, size=14, bold=True, color="1F3864")
RED_B = Font(name=F, size=12, bold=True, color="C00000")
HFILL = PatternFill("solid", fgColor="1F3864")
YELLOW = PatternFill("solid", fgColor="FFFF00")
DRAFT_FILL = PatternFill("solid", fgColor="FCE4D6")
THIN = Side(style="thin", color="BFBFBF")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
NOB = Border()
WRAP = Alignment(wrap_text=True, vertical="top")
TOP = Alignment(vertical="top")
AMT = '#,##0.00;(#,##0.00);"-"'
QTY = '#,##0.###;(#,##0.###);"-"'
DATE = "dd-mmm-yyyy"
CF_TRANSFER = "Transfers between own cash accounts"


def rs(c):
    return c / 100


class WB:
    def __init__(self, spec):
        self.s = spec
        self.co = spec["co"]
        self.wb = Workbook()
        self.wb.remove(self.wb.active)
        self.checks = []
        self.label = f'{spec["code"]} {spec["name"]}'

    # ── helpers ──
    def sheet(self, name, widths):
        ws = self.wb.create_sheet(name)
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[L(i)].width = w
        ws.sheet_view.showGridLines = False
        return ws

    def title(self, ws, text, sub=None):
        ws["A1"] = f'{self.s["code"]} - {text}'; ws["A1"].font = TITLE
        ws["A2"] = "DRAFT - pending chartered accountant validation"
        ws["A2"].font = Font(name=F, size=10, bold=True, color="C00000")
        if sub:
            ws["A3"] = sub; ws["A3"].font = Font(name=F, size=9, italic=True, color="595959")

    def header(self, ws, row, cols, col0=1):
        for i, h in enumerate(cols):
            c = ws.cell(row=row, column=col0 + i, value=h)
            c.font = HDR; c.fill = HFILL; c.alignment = Alignment(wrap_text=True, vertical="center"); c.border = BOX
        ws.row_dimensions[row].height = 30

    def put(self, ws, r, c, v, font=BLACK, fmt=None, fill=None, wrap=False, bold=False, border=True):
        cell = ws.cell(row=r, column=c, value=v)
        cell.font = Font(name=F, size=10, bold=True, color=font.color) if bold else font
        if fmt: cell.number_format = fmt
        if fill: cell.fill = fill
        cell.alignment = WRAP if wrap else TOP
        cell.border = BOX if border else NOB
        return cell

    def note(self, ws, r, c, text, bold=True):
        return self.put(ws, r, c, text, bold=bold, border=False)

    def check(self, label, expr):
        self.checks.append((label, expr))

    # ── placeholders for workings ──
    def resolve(self, expr):
        def rep(m):
            kind, *args = m.group(1).split(":")
            if kind == "mov":
                return self.tb_acct(self.TB["mov_col"][int(args[1])], args[0])
            if kind == "movq":
                return self.tb_acct(self.TB["mov_total"], args[0])
            if kind == "bal":
                return self.tb_acct(self.TB["close_col"][int(args[1])], args[0])
            if kind == "j":
                J = self.J["rng"]
                return (f'(SUMIFS({J("G")},{J("B")},"{args[0]}",{J("D")},"{args[1]}")'
                        f'-SUMIFS({J("H")},{J("B")},"{args[0]}",{J("D")},"{args[1]}"))')
            if kind == "r":
                return self.rate_cells[args[0]]
            raise ValueError(kind)
        return re.sub(r"\{([^}]+)\}", rep, expr)

    # ─────────────────────────── sheets ───────────────────────────
    def build(self, out_path):
        s, co = self.s, self.co
        self.readme = self.sheet("Read Me", [26, 100])
        self.assumptions()
        if s.get("parties") or s.get("products"):
            self.parties()
        self.events()
        if co.doc_lines:
            self.documents_placeholder = self.sheet("Documents", [12, 8, 44, 9, 10, 14, 16, 3, 14, 16, 16, 16, 16, 12])
        self.journal()
        self.accounts()
        self.trial_balance()
        self.statements()
        self.cash_flow()
        if co.stock_moves:
            self.stock()
        if co.vat_records:
            self.vat()
        if co.doc_lines:
            self.documents()
        if any(d.kind != "advance" for d in co.docs.values()):
            self.arap()
        if co.adv_moves:
            self.advances()
        if s.get("workings"):
            self.workings()
        self.events_fill_counts()
        self.checks_sheet()
        self.review_log()
        order = ["Read Me", "Assumptions", "Parties & Items", "Events", "Documents", "Journal", "Accounts", "Trial Balance",
                 "Statements", "Cash Flow", "Workings", "Stock", "VAT", "AR & AP", "Advances & Deposits", "Checks", "CA Review Log"]
        self.wb._sheets = [self.wb[n] for n in order if n in self.wb.sheetnames]
        self.readme_fill()
        for ws in self.wb.worksheets:
            ws.page_setup.orientation = "landscape"; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
            ws.sheet_properties.pageSetUpPr.fitToPage = True
            ws.oddHeader.right.text = "DRAFT - pending CA validation"
        self.wb.calculation.fullCalcOnLoad = True
        self.wb.save(out_path)
        return len(self.checks)

    def assumptions(self):
        s = self.s
        ws = self.sheet("Assumptions", [10, 34, 64, 42, 30])
        self.title(ws, "Company profile, Sri Lankan rules applied, policies, and questions for the chartered accountant")
        r = 5
        self.note(ws, r, 1, "Company profile"); r += 1
        for k, v in s["profile"]:
            self.put(ws, r, 2, k, bold=True); self.put(ws, r, 3, v, BLUE, wrap=True)
            ws.row_dimensions[r].height = 15 * max(1, len(str(v)) // 62 + 1); r += 1
        self.rate_cells = {}
        if s.get("rates"):
            r += 1
            self.note(ws, r, 1, "Rates used by the formulas (change here and every working recalculates)"); r += 1
            for name, label, value, fmt, comment in s["rates"]:
                self.put(ws, r, 2, label, bold=True)
                c = self.put(ws, r, 3, value, BLUE, fmt, fill=YELLOW)
                if comment:
                    c.comment = Comment(comment, "Golden key")
                    self.put(ws, r, 4, comment, BLUE, wrap=True)
                    ws.row_dimensions[r].height = 15 * max(1, len(comment) // 40 + 1)
                self.rate_cells[name] = f"'Assumptions'!$C${r}"
                r += 1
        r += 1
        self.note(ws, r, 1, "Rules applied (each event lists the rule IDs it tests)"); r += 1
        self.header(ws, r, ["Rule", "Topic", "Treatment in this answer key", "Basis / source", "CA question"]); r += 1
        for row in s["rules"]:
            for i, v in enumerate(row):
                self.put(ws, r, 1 + i, v, BLUE, wrap=True)
            ws.row_dimensions[r].height = 15 * max(2, len(row[2]) // 60 + 1); r += 1
        r += 1
        self.note(ws, r, 1, "Out of scope for v1 (deliberately excluded)"); r += 1
        for t in s.get("out_of_scope", []):
            self.put(ws, r, 2, "-"); self.put(ws, r, 3, t, BLUE, wrap=True)
            ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=5)
            ws.row_dimensions[r].height = 15 * max(1, len(t) // 120 + 1); r += 1
        r += 1
        self.note(ws, r, 1, "Questions for the chartered accountant (please answer in the yellow cells)"); r += 1
        self.header(ws, r, ["ID", "Rule", "Question", "Events affected", "CA answer"]); r += 1
        for q in s.get("questions", []):
            self.put(ws, r, 1, q[0], BLUE); self.put(ws, r, 2, q[1], BLUE); self.put(ws, r, 3, q[2], BLUE, wrap=True)
            self.put(ws, r, 4, q[3], BLUE, wrap=True); self.put(ws, r, 5, None, fill=YELLOW, wrap=True)
            ws.row_dimensions[r].height = 15 * max(2, len(q[2]) // 60 + 1); r += 1
        if s.get("gaps"):
            r += 1
            self.note(ws, r, 1, "Known gaps in BookOne today (for the developers, not for the CA)"); r += 1
            for g in s["gaps"]:
                self.put(ws, r, 2, ", ".join(g["events"]), BLUE, wrap=True); self.put(ws, r, 3, g["gap"], BLUE, wrap=True)
                ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=5)
                ws.row_dimensions[r].height = 15 * max(2, len(g["gap"]) // 110 + 1); r += 1

    def parties(self):
        s = self.s
        ws = self.sheet("Parties & Items", [10, 12, 40, 14, 36, 44])
        self.title(ws, "Parties, products and locations (all names and TINs are fictional)")
        r = 4
        if s.get("parties"):
            self.header(ws, r, ["ID", "Kind", "Name", "TIN (fictional)", "Address", "Note"]); r += 1
            for p in s["parties"]:
                for i, v in enumerate(p):
                    self.put(ws, r, 1 + i, v, BLUE, wrap=i in (4, 5))
                r += 1
            r += 1
        if s.get("products"):
            self.header(ws, r, ["SKU", "Unit", "Name", "VAT", "Note", ""]); r += 1
            for p in s["products"]:
                self.put(ws, r, 1, p[0], BLUE); self.put(ws, r, 2, p[2], BLUE); self.put(ws, r, 3, p[1], BLUE)
                self.put(ws, r, 4, p[3], BLUE); self.put(ws, r, 5, p[4], BLUE, wrap=True); r += 1
            r += 1
        if s.get("locations"):
            self.header(ws, r, ["Code", "", "Location", "", "", ""]); r += 1
            for a, b in s["locations"]:
                self.put(ws, r, 1, a, BLUE); self.put(ws, r, 3, b, BLUE); r += 1

    def events(self):
        co = self.co
        mod = bool(co.modules)
        cols = ["ID", "Performed on", "Posting date", "Type", "What happens", "Expected outcome", "Rules applied", "Journal lines"]
        widths = [7, 12, 12, 18, 64, 20, 16, 9]
        if mod:
            cols.append("Needs BookOne module"); widths.append(18)
        cols += ["CA verdict", "CA comment"]; widths += [13, 40]
        ws = self.sheet("Events", widths)
        self.title(ws, "Events in processing order", "CA: mark each row Agree / Disagree / Query in the yellow column and add any comment.")
        self.header(ws, 4, cols)
        dv = DataValidation(type="list", formula1='"Agree,Disagree,Query"', allow_blank=True)
        ws.add_data_validation(dv)
        r = 5
        vc = 9 + (1 if mod else 0)
        for ev in co.events:
            self.put(ws, r, 1, ev["id"], BLUE); self.put(ws, r, 2, ev["performedOn"], BLUE, DATE); self.put(ws, r, 3, ev["date"], BLUE, DATE)
            self.put(ws, r, 4, ev["type"], BLUE)
            txt = ev["summary"] + (f"\nREJECTED: {ev['rejectReason']}" if "rejectReason" in ev else "")
            self.put(ws, r, 5, txt, BLUE, wrap=True)
            red = Font(name=F, size=10, bold=True, color="C00000")
            self.put(ws, r, 6, ev["outcome"], red if ev["outcome"] == "rejected" else BLUE, wrap=True)
            self.put(ws, r, 7, ", ".join(ev["rules"]), BLUE, wrap=True)
            self.put(ws, r, 8, None, fmt=QTY)
            if mod:
                self.put(ws, r, 9, co.modules.get(ev["id"], ""), Font(name=F, size=10, color="7030A0"), wrap=True)
            self.put(ws, r, vc, None, fill=YELLOW); self.put(ws, r, vc + 1, None, fill=YELLOW, wrap=True)
            dv.add(f"{L(vc)}{r}")
            ws.row_dimensions[r].height = 14 * max(2, len(txt) // 72 + 1)
            r += 1
        ws.freeze_panes = "B5"
        self.EV = dict(first=5, last=r - 1)

    def events_fill_counts(self):
        ws = self.wb["Events"]
        for r in range(self.EV["first"], self.EV["last"] + 1):
            ws.cell(row=r, column=8).value = f"=COUNTIF({self.J['rng']('B')},A{r})"
        self.check("Rejected events have no journal lines",
                   f"SUMPRODUCT(('Events'!F{self.EV['first']}:F{self.EV['last']}=\"rejected\")*('Events'!H{self.EV['first']}:H{self.EV['last']}))")

    def journal(self):
        co = self.co
        ws = self.sheet("Journal", [11, 8, 12, 8, 30, 10, 14, 14, 30, 46, 10])
        self.title(ws, "Expected journal (every line the system must post)",
                   "Blue = expected answer (hard-coded). Black = formula. One row per journal line; amounts in LKR.")
        self.header(ws, 4, ["Entry", "Event", "Date", "Account", "Account name", "Party", "Debit (LKR)", "Credit (LKR)",
                            "Cash-flow class (cash lines only)", "Memo", "Entry check"])
        r = 5
        n = len(co.lines)
        last = 4 + n
        for l in co.lines:
            self.put(ws, r, 1, l.entry, BLUE); self.put(ws, r, 2, l.event, BLUE); self.put(ws, r, 3, l.date, BLUE, DATE)
            self.put(ws, r, 4, l.account, BLUE)
            self.put(ws, r, 5, f"=IFERROR(INDEX('Accounts'!$B$5:$B$80,MATCH(D{r},'Accounts'!$A$5:$A$80,0)),\"?\")", GREEN)
            self.put(ws, r, 6, l.party or "", BLUE)
            self.put(ws, r, 7, rs(l.debit) if l.debit else None, BLUE, AMT); self.put(ws, r, 8, rs(l.credit) if l.credit else None, BLUE, AMT)
            self.put(ws, r, 9, l.cf or "", BLUE); self.put(ws, r, 10, l.memo, BLUE)
            self.put(ws, r, 11, f'=IF(ABS(SUMIFS($G$5:$G${last},$A$5:$A${last},A{r})-SUMIFS($H$5:$H${last},$A$5:$A${last},A{r}))<0.005,"OK","DIFF")')
            r += 1
        self.put(ws, r + 1, 6, "Totals", bold=True)
        self.put(ws, r + 1, 7, f"=SUM(G5:G{last})", fmt=AMT, bold=True); self.put(ws, r + 1, 8, f"=SUM(H5:H{last})", fmt=AMT, bold=True)
        ws.freeze_panes = "A5"
        self.J = dict(last=last, tot=r + 1, rng=lambda col: f"'Journal'!${col}$5:${col}${last}")
        self.check("Journal: total debits = total credits", f"'Journal'!G{r + 1}-'Journal'!H{r + 1}")
        self.check("Journal: every entry balances (count of entries not OK)", f'COUNTIF({self.J["rng"]("K")},"DIFF")')

    def accounts(self):
        s = self.s
        ws = self.sheet("Accounts", [8, 38, 11, 11, 44, 12, 10])
        self.title(ws, "Chart of accounts used")
        self.header(ws, 4, ["Code", "Name", "Type", "Normal side", "Statement line", "Cash & cash equivalent", "Custom?"])
        line_of = {}
        for name, accts, _ in s["pl"]:
            for a in accts: line_of[a] = name
        for name, accts, _ in s["sofp"]:
            for a in accts: line_of[a] = name
        for i, a in enumerate(s["chart"]):
            r = 5 + i
            vals = [a[0], a[1], a[2], a[3], line_of[a[0]], "Yes" if a[5] else "", "custom" if a[0] in s.get("custom_accounts", ()) else ""]
            for c, v in enumerate(vals, 1):
                self.put(ws, r, c, v, BLUE)
        r = 6 + len(s["chart"])
        self.note(ws, r, 1, "Codes not marked 'custom' are BookOne defaults (packages/accounting/src/chart-of-accounts.ts). Custom accounts are created "
                  "in the scenario's company setup. BookOne's type for income accounts is 'revenue'.", bold=False)
        self.line_of = line_of

    def trial_balance(self):
        s = self.s
        snaps, ms = s["snapshots"], s["month_starts"]
        nd = len(snaps)
        chart = s["chart"]
        n = len(chart)
        ws = self.sheet("Trial Balance", [8, 34, 38] + [15] * (2 * nd + 2))
        self.title(ws, "Trial balance at each month end (formulas from the Journal sheet)")
        for c in range(1, 4 + 2 * nd):
            for rr in (4, 5):
                ws.cell(row=rr, column=c).font = HDR; ws.cell(row=rr, column=c).fill = HFILL
        ws.cell(row=4, column=1, value="Code"); ws.cell(row=4, column=2, value="Account"); ws.cell(row=4, column=3, value="Statement line")
        for k, at in enumerate(snaps):
            c0 = 4 + 2 * k
            ws.merge_cells(start_row=4, start_column=c0, end_row=4, end_column=c0 + 1)
            cell = ws.cell(row=4, column=c0, value=at); cell.number_format = DATE; cell.alignment = Alignment(horizontal="center")
            ws.cell(row=5, column=c0, value="Debit"); ws.cell(row=5, column=c0 + 1, value="Credit")
        sb0 = 6 + n + 5
        D = self.J["rng"]
        for i, a in enumerate(chart):
            r = 6 + i
            self.put(ws, r, 1, a[0])
            self.put(ws, r, 2, f"=INDEX('Accounts'!$B$5:$B$80,MATCH(A{r},'Accounts'!$A$5:$A$80,0))", GREEN)
            self.put(ws, r, 3, f"=INDEX('Accounts'!$E$5:$E$80,MATCH(A{r},'Accounts'!$A$5:$A$80,0))", GREEN)
            for k in range(nd):
                c0 = 4 + 2 * k
                sref = f"{L(3 + k)}{sb0 + 2 + i}"
                self.put(ws, r, c0, f"=MAX(0,{sref})", fmt=AMT); self.put(ws, r, c0 + 1, f"=MAX(0,-{sref})", fmt=AMT)
        tr = 6 + n
        self.put(ws, tr, 2, "Totals", bold=True)
        for k in range(nd):
            c0 = 4 + 2 * k
            self.put(ws, tr, c0, f"=SUM({L(c0)}6:{L(c0)}{tr - 1})", fmt=AMT, bold=True)
            self.put(ws, tr, c0 + 1, f"=SUM({L(c0 + 1)}6:{L(c0 + 1)}{tr - 1})", fmt=AMT, bold=True)
            self.check(f"Trial balance balances at {snaps[k]:%d-%b-%Y}", f"'Trial Balance'!{L(c0)}{tr}-'Trial Balance'!{L(c0 + 1)}{tr}")
        self.note(ws, sb0, 1, "Working table: signed balances (debit +, credit -) and movements, used by the statements")
        cols = ["Code", "Statement line"] + [f"Closing {at:%d-%b}" for at in snaps] + ["Opening entries"] + \
               [f"Movement {m:%b}" for m in ms] + ["Movement total"]
        self.header(ws, sb0 + 1, cols)
        oe = s["opening_events"]
        for i, a in enumerate(chart):
            r = sb0 + 2 + i
            self.put(ws, r, 1, f"=A{6 + i}"); self.put(ws, r, 2, f"=C{6 + i}")
            for k, at in enumerate(snaps):
                dd = f"DATE({at.year},{at.month},{at.day})"
                self.put(ws, r, 3 + k, f'=SUMIFS({D("G")},{D("D")},$A{r},{D("C")},"<="&{dd})-SUMIFS({D("H")},{D("D")},$A{r},{D("C")},"<="&{dd})', fmt=AMT)
            co_ = 3 + nd
            op = "+".join(f'SUMIFS({D("G")},{D("D")},$A{r},{D("B")},"{e}")-SUMIFS({D("H")},{D("D")},$A{r},{D("B")},"{e}")' for e in oe)
            self.put(ws, r, co_, "=" + op, fmt=AMT)
            for k, (m0, at) in enumerate(zip(ms, snaps)):
                d0 = f"DATE({m0.year},{m0.month},{m0.day})"; d1 = f"DATE({at.year},{at.month},{at.day})"
                self.put(ws, r, co_ + 1 + k,
                         f'=SUMIFS({D("G")},{D("D")},$A{r},{D("C")},">="&{d0},{D("C")},"<="&{d1})'
                         f'-SUMIFS({D("H")},{D("D")},$A{r},{D("C")},">="&{d0},{D("C")},"<="&{d1})', fmt=AMT)
            self.put(ws, r, co_ + 1 + nd, f"=SUM({L(co_ + 1)}{r}:{L(co_ + nd)}{r})", fmt=AMT)
        ws.freeze_panes = "D6"
        self.TB = dict(first=sb0 + 2, last=sb0 + 1 + n, close_col=[L(3 + k) for k in range(nd)], open_col=L(3 + nd),
                       mov_col=[L(4 + nd + k) for k in range(nd)], mov_total=L(4 + 2 * nd), tot=tr)

    def tb_line(self, col, line):
        T = self.TB
        return f"SUMIFS('Trial Balance'!${col}${T['first']}:${col}${T['last']},'Trial Balance'!$B${T['first']}:$B${T['last']},\"{line}\")"

    def tb_acct(self, col, code):
        T = self.TB
        return f"SUMIFS('Trial Balance'!${col}${T['first']}:${col}${T['last']},'Trial Balance'!$A${T['first']}:$A${T['last']},\"{code}\")"

    def statements(self):
        s = self.s
        snaps, ms = s["snapshots"], s["month_starts"]
        nd = len(snaps)
        ws = self.sheet("Statements", [56] + [16] * (nd + 1))
        self.title(ws, "Financial statements (SLFRS for SMEs presentation; formulas)")
        self.note(ws, 5, 1, "STATEMENT OF PROFIT OR LOSS (LKR)")
        self.header(ws, 6, ["Line"] + [f"{m:%B %Y}" for m in ms] + ["Total for the period"])
        r = 7
        PL = {}
        first = r
        pl = s["pl"]
        has_cos = any(k == "cos" for _, _, k in pl)
        gp_row = None
        line_rows = []
        for i, (name, accts, kind) in enumerate(pl):
            self.put(ws, r, 1, name)
            for k in range(nd):
                self.put(ws, r, 2 + k, f"=-{self.tb_line(self.TB['mov_col'][k], name)}", fmt=AMT)
            self.put(ws, r, 2 + nd, f"=SUM(B{r}:{L(1 + nd)}{r})", fmt=AMT)
            PL[name] = r; line_rows.append(r); r += 1
            nxt = pl[i + 1][2] if i + 1 < len(pl) else None
            if has_cos and kind == "cos" and nxt != "cos" and gp_row is None:
                self.put(ws, r, 1, "Gross profit", bold=True)
                for k in range(nd + 1):
                    self.put(ws, r, 2 + k, f"=SUM({L(2 + k)}{first}:{L(2 + k)}{r - 1})", fmt=AMT, bold=True)
                gp_row = r; r += 1
        self.put(ws, r, 1, "Profit before tax", bold=True)
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, "=" + "+".join(f"{L(2 + k)}{x}" for x in line_rows), fmt=AMT, bold=True)
        PL["pbt"] = r; r += 1
        self.put(ws, r, 1, "Income tax expense (not modelled in v1)")
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, 0, BLUE, AMT)
        r += 1
        self.put(ws, r, 1, "Profit for the period", bold=True)
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, f"={L(2 + k)}{r - 2}-{L(2 + k)}{r - 1}", fmt=AMT, bold=True)
        PL["profit"] = r
        r += 3
        self.note(ws, r, 1, "STATEMENT OF FINANCIAL POSITION (LKR)"); r += 1
        self.header(ws, r, ["Line"] + [f"As at {at:%d %B %Y}" for at in snaps]); r += 1
        SF = {}
        sofp = s["sofp"]

        def block(title, secs, sign):
            nonlocal r
            items = [(n_, a_) for n_, a_, sec in sofp if sec in secs]
            if not items:
                return []
            self.put(ws, r, 1, title, bold=True); r += 1
            rows = []
            for name, _ in items:
                self.put(ws, r, 1, "  " + name)
                for k in range(nd):
                    self.put(ws, r, 2 + k, f"={'-' if sign < 0 else ''}{self.tb_line(self.TB['close_col'][k], name)}", fmt=AMT)
                rows.append(r); r += 1
            return rows

        a_rows = block("Non-current assets", ("nca",), 1) + block("Current assets", ("ca", "cash"), 1)
        self.put(ws, r, 1, "Total assets", bold=True)
        for k in range(nd):
            self.put(ws, r, 2 + k, "=" + "+".join(f"{L(2 + k)}{x}" for x in a_rows), fmt=AMT, bold=True)
        SF["ta"] = r; r += 2
        self.put(ws, r, 1, "Equity", bold=True); r += 1
        e_rows = []
        for name, accts, sec in sofp:
            if sec == "eq_open":
                self.put(ws, r, 1, "  " + name)
                for k in range(nd):
                    self.put(ws, r, 2 + k, f"=-{self.tb_line(self.TB['close_col'][k], name)}", fmt=AMT)
                e_rows.append(r); r += 1
        self.put(ws, r, 1, "  Profit for the year to date")
        for k in range(nd):
            self.put(ws, r, 2 + k, f"=SUM($B${PL['profit']}:{L(2 + k)}${PL['profit']})", fmt=AMT)
        e_rows.append(r); r += 1
        for name, accts, sec in sofp:
            if sec == "drawings":
                self.put(ws, r, 1, "  " + name)
                for k in range(nd):
                    self.put(ws, r, 2 + k, f"=-{self.tb_line(self.TB['close_col'][k], name)}", fmt=AMT)
                e_rows.append(r); r += 1
        self.put(ws, r, 1, "Total equity", bold=True)
        for k in range(nd):
            self.put(ws, r, 2 + k, "=" + "+".join(f"{L(2 + k)}{x}" for x in e_rows), fmt=AMT, bold=True)
        SF["te"] = r; r += 2
        l_rows = block("Non-current liabilities", ("ncl",), -1) + block("Current liabilities", ("cl", "cl_other"), -1)
        if l_rows:
            self.put(ws, r, 1, "Total liabilities", bold=True)
            for k in range(nd):
                self.put(ws, r, 2 + k, "=" + "+".join(f"{L(2 + k)}{x}" for x in l_rows), fmt=AMT, bold=True)
            SF["tl"] = r; r += 2
        self.put(ws, r, 1, "Total equity and liabilities", bold=True)
        for k in range(nd):
            self.put(ws, r, 2 + k, f"={L(2 + k)}{SF['te']}" + (f"+{L(2 + k)}{SF['tl']}" if "tl" in SF else ""), fmt=AMT, bold=True)
        SF["tel"] = r; r += 1
        self.put(ws, r, 1, "Check: total assets - total equity and liabilities")
        for k in range(nd):
            self.put(ws, r, 2 + k, f"={L(2 + k)}{SF['ta']}-{L(2 + k)}{SF['tel']}", fmt=AMT)
            self.check(f"Statement of financial position balances at {snaps[k]:%d-%b-%Y}", f"'Statements'!{L(2 + k)}{r}")
        # profit = change in equity check (last date)
        self.PL, self.SF = PL, SF
        eq_open = "+".join(self.tb_line(self.TB["open_col"], n_) for n_, _, sec in sofp if sec == "eq_open")
        drw = "+".join(self.tb_line(self.TB["close_col"][-1], n_) for n_, _, sec in sofp if sec == "drawings") or "0"
        self.check("Profit for the period = change in equity (excluding drawings)",
                   f"'Statements'!{L(2 + nd)}{PL['profit']}-('Statements'!{L(1 + nd)}{SF['te']}+({eq_open})+({drw}))")

    def cash_flow(self):
        s = self.s
        snaps, ms = s["snapshots"], s["month_starts"]
        nd = len(snaps)
        D = self.J["rng"]
        ws = self.sheet("Cash Flow", [60] + [16] * (nd + 1))
        self.title(ws, "Statement of cash flows (direct method, LKAS 7 para 18(a)) with indirect reconciliation",
                   "Cash and cash equivalents = cash on hand and bank accounts. Opening balance entries are not cash flows.")
        self.header(ws, 5, ["Line"] + [f"{m:%B %Y}" for m in ms] + ["Total for the period"])
        r = 6
        R = {}

        def cf_sum(cls, k):
            m0, at = ms[k], snaps[k]
            d = f'{D("C")},">="&DATE({m0.year},{m0.month},{m0.day}),{D("C")},"<="&DATE({at.year},{at.month},{at.day})'
            return f'SUMIFS({D("G")},{D("I")},"{cls}",{d})-SUMIFS({D("H")},{D("I")},"{cls}",{d})'
        sec_rows = {}
        for sect, title, total in (("operating", "Cash flows from operating activities", "Net cash from operating activities"),
                                   ("investing", "Cash flows from investing activities", "Net cash from investing activities"),
                                   ("financing", "Cash flows from financing activities", "Net cash from financing activities")):
            self.put(ws, r, 1, title, bold=True); r += 1
            f0 = r
            for cls in s["cf"][sect]:
                self.put(ws, r, 1, "  " + cls)
                for k in range(nd):
                    self.put(ws, r, 2 + k, "=" + cf_sum(cls, k), fmt=AMT)
                self.put(ws, r, 2 + nd, f"=SUM(B{r}:{L(1 + nd)}{r})", fmt=AMT); r += 1
            self.put(ws, r, 1, total, bold=True)
            for k in range(nd + 1):
                self.put(ws, r, 2 + k, f"=SUM({L(2 + k)}{f0}:{L(2 + k)}{r - 1})" if r > f0 else 0, fmt=AMT, bold=True)
            sec_rows[sect] = r; r += 1
        R["op"] = sec_rows["operating"]
        self.put(ws, r, 1, "Net change in cash and cash equivalents", bold=True)
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, "=" + "+".join(f"{L(2 + k)}{x}" for x in sec_rows.values()), fmt=AMT, bold=True)
        R["net"] = r; r += 1
        self.put(ws, r, 1, "Cash and cash equivalents at the start")
        self.put(ws, r, 2, f'=SUMIFS({D("G")},{D("I")},"Opening*")-SUMIFS({D("H")},{D("I")},"Opening*")', fmt=AMT)
        for k in range(1, nd):
            self.put(ws, r, 2 + k, f"={L(1 + k)}{r + 1}", fmt=AMT)
        self.put(ws, r, 2 + nd, f"=B{r}", fmt=AMT)
        R["start"] = r; r += 1
        self.put(ws, r, 1, "Cash and cash equivalents at the end", bold=True)
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, f"={L(2 + k)}{R['start']}+{L(2 + k)}{R['net']}", fmt=AMT, bold=True)
        R["end"] = r; r += 1
        self.put(ws, r, 1, "Memo: transfers between own cash accounts (net, must be 0)")
        for k in range(nd):
            self.put(ws, r, 2 + k, "=" + cf_sum(CF_TRANSFER, k), fmt=AMT)
            self.check(f"Own-account transfers net to zero ({snaps[k]:%b %Y})", f"'Cash Flow'!{L(2 + k)}{r}")
        r += 1
        self.put(ws, r, 1, "Check: closing cash per trial balance")
        cash_lines = [n_ for n_, _, sec in s["sofp"] if sec == "cash"]
        for k in range(nd):
            self.put(ws, r, 2 + k, "=" + "+".join(self.tb_line(self.TB["close_col"][k], n_) for n_ in cash_lines), fmt=AMT)
            self.check(f"Cash flow closing = cash per TB at {snaps[k]:%d-%b-%Y}", f"'Cash Flow'!{L(2 + k)}{R['end']}-'Cash Flow'!{L(2 + k)}{r}")
        r += 3
        self.note(ws, r, 1, "RECONCILIATION: profit to net cash from operating activities (indirect method)"); r += 1
        self.header(ws, r, ["Line"] + [f"{m:%B %Y}" for m in ms] + ["Total for the period"]); r += 1
        i0 = r
        self.put(ws, r, 1, "Profit before tax")
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, f"='Statements'!{L(2 + k)}{self.PL['pbt']}", GREEN, AMT)
        r += 1
        if s.get("noncash"):
            self.put(ws, r, 1, "  Add back non-cash items (" + ", ".join(s["noncash"]) + ")")
            for k in range(nd):
                self.put(ws, r, 2 + k, "=" + "+".join(self.tb_acct(self.TB["mov_col"][k], a) for a in s["noncash"]), fmt=AMT)
            self.put(ws, r, 2 + nd, f"=SUM(B{r}:{L(1 + nd)}{r})", fmt=AMT); r += 1
        for name, accts, sec in s["sofp"]:
            if sec not in ("ca", "cl"):
                continue
            self.put(ws, r, 1, f"  (Increase)/decrease in {name.lower()}" if sec == "ca" else f"  Increase/(decrease) in {name.lower()}")
            for k in range(nd):
                prev = self.TB["open_col"] if k == 0 else self.TB["close_col"][k - 1]
                self.put(ws, r, 2 + k, f"=-({self.tb_line(self.TB['close_col'][k], name)}-{self.tb_line(prev, name)})", fmt=AMT)
            self.put(ws, r, 2 + nd, f"=SUM(B{r}:{L(1 + nd)}{r})", fmt=AMT); r += 1
        self.put(ws, r, 1, "Net cash from operating activities (indirect)", bold=True)
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, f"=SUM({L(2 + k)}{i0}:{L(2 + k)}{r - 1})", fmt=AMT, bold=True)
        R["ind"] = r; r += 1
        self.put(ws, r, 1, "Check: direct - indirect (must be 0)")
        for k in range(nd + 1):
            self.put(ws, r, 2 + k, f"={L(2 + k)}{R['op']}-{L(2 + k)}{R['ind']}", fmt=AMT)
        for k in range(nd):
            self.check(f"Cash flow direct = indirect ({snaps[k]:%b %Y})", f"'Cash Flow'!{L(2 + k)}{r}")
        self.R = R

    def stock(self):
        s, co = self.s, self.co
        snaps = s["snapshots"]
        ws = self.sheet("Stock", [8, 12, 12, 16, 12, 8, 9, 8, 12, 14, 16])
        self.title(ws, "Inventory movements and FIFO layers",
                   "Layer = one receipt at one cost. A transferred layer keeps its ID and cost at the new location.")
        self.header(ws, 4, ["Event", "Date", "Document", "Kind", "Product", "Location", "Layer", "Account", "Qty", "Unit cost", "Value (LKR)"])
        r = 5
        for m in co.stock_moves:
            for c, v, f_ in ((1, m["event"], None), (2, m["date"], DATE), (3, m["doc"], None), (4, m["kind"], None), (5, m["product"], None),
                             (6, m["location"], None), (7, m["layer"], None), (8, m.get("account", "5100"), None), (9, m["qty"], QTY)):
                self.put(ws, r, c, v, BLUE, f_)
            self.put(ws, r, 10, rs(m["unit_cost"]), BLUE, '#,##0.00##')
            if m.get("value_fixed") or m["kind"] == "price_adjustment" or m["value"] != round(m["qty"] * m["unit_cost"]):
                self.put(ws, r, 11, rs(m["value"]), BLUE, AMT)
            else:
                self.put(ws, r, 11, f"=ROUND(I{r}*J{r},2)", fmt=AMT)
            r += 1
        last = r - 1
        SM = lambda col: f"${col}$5:${col}${last}"
        r += 2
        self.note(ws, r, 1, "Closing layers at each month end"); r += 1
        cols = ["Account", "Product", "Location", "Layer"]
        for at in snaps:
            cols += [f"Qty {at:%d-%b}", f"Value {at:%d-%b}"]
        self.header(ws, r, cols); r += 1
        keys = sorted({(m.get("account", "5100"), m["product"], m["location"], m["layer"]) for m in co.stock_moves})
        f0 = r
        for a, p, loc, lid in keys:
            self.put(ws, r, 1, a); self.put(ws, r, 2, p); self.put(ws, r, 3, loc); self.put(ws, r, 4, lid)
            for k, at in enumerate(snaps):
                dc = f'{SM("B")},"<="&DATE({at.year},{at.month},{at.day})'
                crit = f'{SM("H")},$A{r},{SM("E")},$B{r},{SM("F")},$C{r},{SM("G")},$D{r},{dc}'
                self.put(ws, r, 5 + 2 * k, f"=SUMIFS({SM('I')},{crit})", fmt=QTY)
                self.put(ws, r, 6 + 2 * k, f"=SUMIFS({SM('K')},{crit})", fmt=AMT)
            r += 1
        l1 = r - 1
        r += 1
        self.note(ws, r, 1, "Stock value by account vs general ledger"); r += 1
        self.header(ws, r, ["Account", "", "", ""] + sum(([f"FIFO {at:%d-%b}", f"GL {at:%d-%b}"] for at in snaps), [])); r += 1
        for a in s.get("inventory_accounts", ["5100"]):
            self.put(ws, r, 1, a)
            for k, at in enumerate(snaps):
                self.put(ws, r, 5 + 2 * k, f"=SUMIFS({L(6 + 2 * k)}{f0}:{L(6 + 2 * k)}{l1},$A${f0}:$A${l1},$A{r})", fmt=AMT)
                self.put(ws, r, 6 + 2 * k, f"={self.tb_acct(self.TB['close_col'][k], a)}", GREEN, AMT)
                self.check(f"Inventory account {a} = FIFO layers at {at:%d-%b-%Y}", f"'Stock'!{L(5 + 2 * k)}{r}-'Stock'!{L(6 + 2 * k)}{r}")
            r += 1
        r += 2
        self.note(ws, r, 1, "Inventory journal vs stock movements, per event"); r += 1
        self.header(ws, r, ["Event", "Stock value change", "Inventory journal (Dr - Cr)", "Difference"]); r += 1
        inv = s.get("inventory_accounts", ["5100"])
        evs = []
        for m in co.stock_moves:
            if m["event"] not in evs: evs.append(m["event"])
        for e in sorted({l.event for l in co.lines if l.account in inv}):
            if e not in evs: evs.append(e)
        e0 = r
        J = self.J["rng"]
        for e in evs:
            self.put(ws, r, 1, e)
            self.put(ws, r, 2, f'=SUMIFS({SM("K")},{SM("A")},A{r})', fmt=AMT)
            jj = "+".join(f'SUMIFS({J("G")},{J("B")},A{r},{J("D")},"{a}")-SUMIFS({J("H")},{J("B")},A{r},{J("D")},"{a}")' for a in inv)
            self.put(ws, r, 3, "=" + jj, GREEN, AMT)
            self.put(ws, r, 4, f"=B{r}-C{r}", fmt=AMT); r += 1
        self.check("Inventory journal = stock movement value, event by event", f"SUMPRODUCT(ABS('Stock'!D{e0}:D{r - 1}))")
        ws.freeze_panes = "A5"

    def vat(self):
        s, co = self.s, self.co
        snaps, ms = s["snapshots"], s["month_starts"]
        nd = len(snaps)
        ws = self.sheet("VAT", [8, 12, 20, 10, 13, 44, 16, 16, 3] + [16] * (nd + 1))
        self.title(ws, "VAT records and VAT summary by month and for the period",
                   "Kinds: output = output tax; input = claimable input tax; input_blocked = VAT paid but not claimable (added to cost).")
        self.header(ws, 5, ["Event", "Date", "Document", "Party", "Kind", "Box", "Net (LKR)", "VAT (LKR)"])
        r = 6
        for v in co.vat_records:
            for c, val in ((1, v["event"]), (3, v["doc"]), (4, v["party"]), (5, v["kind"]), (6, v["box"])):
                self.put(ws, r, c, val, BLUE)
            self.put(ws, r, 2, v["date"], BLUE, DATE); self.put(ws, r, 7, rs(v["net"]), BLUE, AMT); self.put(ws, r, 8, rs(v["vat"]), BLUE, AMT)
            r += 1
        last = r - 1
        self.VR = (6, last)
        VR = lambda col: f"${col}$6:${col}${last}"
        r += 2
        self.note(ws, r, 1, "VAT summary (LKR)"); r += 1
        self.header(ws, r, ["", "", "", "", "Kind", "Box", "", "", ""] + [f"{m:%b %Y} VAT" for m in ms] + ["Period VAT"]); r += 1
        boxes = []
        for v in co.vat_records:
            if (v["kind"], v["box"]) not in boxes: boxes.append((v["kind"], v["box"]))
        order = {"output": 0, "input": 1, "input_blocked": 2}
        boxes.sort(key=lambda x: (order.get(x[0], 9), x[1]))
        b0 = r
        for kind, box in boxes:
            self.put(ws, r, 5, kind); self.put(ws, r, 6, box)
            for k, (m0, at) in enumerate(zip(ms, snaps)):
                self.put(ws, r, 10 + k, f'=SUMIFS({VR("H")},{VR("E")},E{r},{VR("F")},F{r},{VR("B")},">="&DATE({m0.year},{m0.month},{m0.day}),{VR("B")},"<="&DATE({at.year},{at.month},{at.day}))', fmt=AMT)
            self.put(ws, r, 10 + nd, f"=SUM({L(10)}{r}:{L(9 + nd)}{r})", fmt=AMT); r += 1
        b1 = r - 1
        VS = {}
        for lbl, kind in (("Total output tax", "output"), ("Total claimable input tax", "input")):
            self.put(ws, r, 6, lbl, bold=True)
            for k in range(nd + 1):
                col = L(10 + k)
                self.put(ws, r, 10 + k, f'=SUMIFS({col}{b0}:{col}{b1},$E${b0}:$E${b1},"{kind}")', fmt=AMT, bold=True)
            VS[kind] = r; r += 1
        self.put(ws, r, 6, "Net VAT payable / (refundable)", bold=True)
        for k in range(nd + 1):
            self.put(ws, r, 10 + k, f"={L(10 + k)}{VS['output']}-{L(10 + k)}{VS['input']}", fmt=AMT, bold=True)
        VS["net"] = r; r += 1
        for lbl, acct, sign, kind in (("GL: output VAT movement (2200)", "2200", -1, "output"), ("GL: input VAT movement (2300)", "2300", 1, "input")):
            if acct not in self.co.chart:
                continue
            self.put(ws, r, 6, lbl)
            for k in range(nd):
                self.put(ws, r, 10 + k, f"={'-' if sign < 0 else ''}{self.tb_acct(self.TB['mov_col'][k], acct)}", GREEN, AMT)
                self.check(f"VAT sheet {kind} tax = GL {acct} movement ({snaps[k]:%b %Y})", f"'VAT'!{L(10 + k)}{VS[kind]}-'VAT'!{L(10 + k)}{r}")
            self.put(ws, r, 10 + nd, f"=SUM({L(10)}{r}:{L(9 + nd)}{r})", fmt=AMT); r += 1
        self.VS = VS
        ws.freeze_panes = "A6"

    def documents(self):
        co = self.co
        ws = self.wb["Documents"]
        self.title(ws, "Document arithmetic (independent recomputation of net, VAT and totals)",
                   "Line net = ROUND(qty x price, 2). VAT = ROUND(standard-rated net x VAT rate, 2) per document. Compared with the VAT sheet.")
        self.header(ws, 4, ["Document", "Event", "Line", "VAT category", "Qty", "Unit price", "Net (LKR)"])
        r = 5
        for d in co.doc_lines:
            self.put(ws, r, 1, d["doc"], BLUE); self.put(ws, r, 2, d["event"], BLUE); self.put(ws, r, 3, d["desc"], BLUE, wrap=True)
            self.put(ws, r, 4, d["cat"], BLUE); self.put(ws, r, 5, d["qty"], BLUE, QTY); self.put(ws, r, 6, rs(d["price"]), BLUE, '#,##0.00##')
            self.put(ws, r, 7, f"=ROUND(E{r}*F{r},2)", fmt=AMT); r += 1
        dl = r - 1
        r += 2
        self.note(ws, r, 1, "Document totals"); r += 1
        self.header(ws, r, ["Document", "Event", "Kind", "", "Net (LKR)", "Standard-rated net", "VAT (LKR)", "", "Total (LKR)",
                            "Net per VAT sheet", "VAT per VAT sheet", "Difference", "Status"]); r += 1
        vr0, vr1 = self.VR
        VR = lambda col: f"'VAT'!${col}${vr0}:${col}${vr1}"
        rate = self.rate_cells["VAT"]
        t0 = r
        seen = []
        for d in co.doc_lines:
            if d["doc"] not in seen: seen.append(d["doc"])
        for doc in seen:
            ev = next(x["event"] for x in co.doc_lines if x["doc"] == doc)
            self.put(ws, r, 1, doc); self.put(ws, r, 2, ev)
            self.put(ws, r, 3, co.docs[doc].kind if doc in co.docs else "")
            self.put(ws, r, 5, f"=SUMIFS($G$5:$G${dl},$A$5:$A${dl},A{r})", fmt=AMT)
            self.put(ws, r, 6, f'=SUMIFS($G$5:$G${dl},$A$5:$A${dl},A{r},$D$5:$D${dl},"std")', fmt=AMT)
            self.put(ws, r, 7, f"=ROUND(F{r}*{rate},2)", fmt=AMT)
            self.put(ws, r, 9, f"=E{r}+G{r}", fmt=AMT)
            self.put(ws, r, 10, f"=ABS(SUMIFS({VR('G')},{VR('C')},A{r}))", GREEN, AMT)
            self.put(ws, r, 11, f"=ABS(SUMIFS({VR('H')},{VR('C')},A{r}))", GREEN, AMT)
            self.put(ws, r, 12, f"=ABS(E{r}-J{r})+ABS(G{r}-K{r})", fmt=AMT)
            self.put(ws, r, 13, f'=IF(L{r}<0.005,"OK","DIFF")'); r += 1
        for m in co.adv_moves:
            if m["kind"] != "customer_advance" or m["gross"] <= 0 or not m["vat"]:
                continue
            self.put(ws, r, 1, m["ref"]); self.put(ws, r, 2, m["event"]); self.put(ws, r, 3, "advance received (VAT-inclusive)")
            self.put(ws, r, 9, rs(m["gross"]), BLUE, AMT)
            self.put(ws, r, 7, f"=ROUND(I{r}*{rate}/(1+{rate}),2)", fmt=AMT)
            self.put(ws, r, 5, f"=I{r}-G{r}", fmt=AMT); self.put(ws, r, 6, f"=E{r}", fmt=AMT)
            self.put(ws, r, 10, f'=ABS(SUMIFS({VR("G")},{VR("C")},A{r},{VR("A")},B{r}))', GREEN, AMT)
            self.put(ws, r, 11, f'=ABS(SUMIFS({VR("H")},{VR("C")},A{r},{VR("A")},B{r}))', GREEN, AMT)
            self.put(ws, r, 12, f"=ABS(E{r}-J{r})+ABS(G{r}-K{r})", fmt=AMT)
            self.put(ws, r, 13, f'=IF(L{r}<0.005,"OK","DIFF")'); r += 1
        self.check("Documents: recomputed net and VAT = VAT sheet (count of DIFF)", f'COUNTIF(\'Documents\'!M{t0}:M{r - 1},"DIFF")')
        ws.freeze_panes = "A5"

    def arap(self):
        s, co = self.s, self.co
        snaps = s["snapshots"]
        nd = len(snaps)
        ws = self.sheet("AR & AP", [12, 8, 13, 10, 12, 14, 7] + [14] * nd + [10] * nd)
        self.title(ws, "Customer and supplier ledgers, allocations and aging (age from document date)",
                   "Open = sign x (total - allocations from the document - allocations to it), up to the date. AR: owed to us +; AP: owed by us +.")
        self.header(ws, 5, ["Document", "Ledger", "Kind", "Party", "Date", "Total (LKR)", "Sign"] + [f"Open {at:%d-%b}" for at in snaps] +
                    [f"Age {at:%d-%b}" for at in snaps])
        docs = sorted([d for d in co.docs.values() if d.kind != "advance"], key=lambda x: (x.ledger, x.date, x.doc_no))
        a0 = 6 + len(docs) + 4
        a1 = a0 + len(co.allocs)
        AL = lambda col: f"${col}${a0 + 1}:${col}${max(a1, a0 + 1)}"
        r = 6
        for d in docs:
            sign = 1 if d.kind in ("invoice", "bill", "refund", "debit_charge") else -1
            for c, v in ((1, d.doc_no), (2, d.ledger), (3, d.kind), (4, d.party)):
                self.put(ws, r, c, v, BLUE)
            self.put(ws, r, 5, d.date, BLUE, DATE); self.put(ws, r, 6, rs(d.total), BLUE, AMT); self.put(ws, r, 7, sign, BLUE)
            for k, at in enumerate(snaps):
                dd = f"DATE({at.year},{at.month},{at.day})"
                self.put(ws, r, 8 + k, f'=IF(E{r}>{dd},0,G{r}*(F{r}-SUMIFS({AL("F")},{AL("D")},A{r},{AL("C")},"<="&{dd})-SUMIFS({AL("F")},{AL("E")},A{r},{AL("C")},"<="&{dd})))', fmt=AMT)
                self.put(ws, r, 8 + nd + k, f"={dd}-E{r}", fmt=QTY)
            r += 1
        dl0, dl1 = 6, r - 1
        DL = lambda col: f"${col}${dl0}:${col}${dl1}"
        self.note(ws, a0 - 1, 1, "Allocations (settlements matched to documents)")
        self.header(ws, a0, ["Allocation", "Event", "Date", "From document", "To document", "Amount (LKR)", "Operation key"])
        r = a0 + 1
        for a in co.allocs:
            for c, v in ((1, a.alloc_id), (2, a.event), (4, a.from_doc), (5, a.to_doc), (7, a.operation_key)):
                self.put(ws, r, c, v, BLUE)
            self.put(ws, r, 3, a.date, BLUE, DATE); self.put(ws, r, 6, rs(a.amount), BLUE, AMT); r += 1
        r += 2
        buckets = [("0-30", 0, 30), ("31-60", 31, 60), ("61-90", 61, 90), ("91+", 91, 100000)]
        J = self.J["rng"]
        for ledger, acct, sg in (("AR", "1300", 1), ("AP", "2100", -1)):
            parties = sorted({d.party for d in docs if d.ledger == ledger})
            if not parties:
                continue
            for k, at in enumerate(snaps):
                self.note(ws, r, 1, f"{ledger} aging at {at:%d %B %Y}"); r += 1
                self.header(ws, r, ["Party"] + [b[0] + " days" for b in buckets] + ["Total", f"GL {acct} for party", "Difference"]); r += 1
                f0 = r
                oc, ac = L(8 + k), L(8 + nd + k)
                for p in parties:
                    self.put(ws, r, 1, p)
                    for bi, (bn, lo, hi) in enumerate(buckets):
                        self.put(ws, r, 2 + bi, f'=SUMIFS({DL(oc)},{DL("D")},$A{r},{DL("B")},"{ledger}",{DL(ac)},">={lo}",{DL(ac)},"<={hi}")', fmt=AMT)
                    self.put(ws, r, 6, f"=SUM(B{r}:E{r})", fmt=AMT)
                    dc = f'"<="&DATE({at.year},{at.month},{at.day})'
                    gl = (f'SUMIFS({J("G")},{J("D")},"{acct}",{J("F")},$A{r},{J("C")},{dc})'
                          f'-SUMIFS({J("H")},{J("D")},"{acct}",{J("F")},$A{r},{J("C")},{dc})')
                    self.put(ws, r, 7, "=" + (f"-({gl})" if sg < 0 else gl), GREEN, AMT)
                    self.put(ws, r, 8, f"=F{r}-G{r}", fmt=AMT); r += 1
                self.put(ws, r, 1, "Total", bold=True)
                for cc in range(2, 9):
                    self.put(ws, r, cc, f"=SUM({L(cc)}{f0}:{L(cc)}{r - 1})", fmt=AMT, bold=True)
                self.check(f"{ledger} ledger = GL {acct}, party by party, at {at:%d-%b-%Y}", f"SUMPRODUCT(ABS('AR & AP'!H{f0}:H{r - 1}))")
                # whole-account check (catches GL lines on the control account with no party)
                self.put(ws, r + 1, 1, f"GL {acct} total")
                self.put(ws, r + 1, 7, f"={'-' if sg < 0 else ''}{self.tb_acct(self.TB['close_col'][k], acct)}", GREEN, AMT)
                self.put(ws, r + 1, 8, f"=F{r}-G{r + 1}", fmt=AMT)
                self.check(f"{ledger} ledger total = GL {acct} total at {at:%d-%b-%Y}", f"'AR & AP'!H{r + 1}")
                r += 3
        ws.freeze_panes = "B6"

    def advances(self):
        s, co = self.s, self.co
        snaps = s["snapshots"]
        nd = len(snaps)
        ws = self.sheet("Advances & Deposits", [12, 18, 8, 10, 8, 12, 14, 14, 14] + [14] * nd)
        self.title(ws, "Advances and deposits ledger (document level) vs general ledger",
                   "Amounts: + increases the balance, - reduces it. Customer advances carry VAT at receipt; 'Net' is what the GL account holds.")
        self.header(ws, 5, ["Reference", "Kind", "Account", "Party", "Event", "Date", "Gross", "VAT", "Net (GL)"] + [f"Open net {at:%d-%b}" for at in snaps])
        r = 6
        for m in co.adv_moves:
            for c, v in ((1, m["ref"]), (2, m["kind"]), (3, m["account"]), (4, m["party"]), (5, m["event"])):
                self.put(ws, r, c, v, BLUE)
            self.put(ws, r, 6, m["date"], BLUE, DATE)
            self.put(ws, r, 7, rs(m["gross"]), BLUE, AMT); self.put(ws, r, 8, rs(m["vat"]), BLUE, AMT); self.put(ws, r, 9, f"=G{r}-H{r}", fmt=AMT)
            for k, at in enumerate(snaps):
                self.put(ws, r, 10 + k, f"=IF(F{r}<=DATE({at.year},{at.month},{at.day}),I{r},0)", fmt=AMT)
            r += 1
        m1 = r - 1
        r += 2
        self.note(ws, r, 1, "Open balance by account vs general ledger"); r += 1
        self.header(ws, r, ["Account", "", "", "", "", "", "", "", ""] + sum(([f"Ledger {at:%d-%b}"] for at in snaps), [])); r += 1
        for a in sorted({m["account"] for m in co.adv_moves}):
            sign = "" if co.chart[a][3] == "debit" else "-"
            self.put(ws, r, 1, a); self.put(ws, r, 2, "ledger")
            for k in range(nd):
                self.put(ws, r, 10 + k, f"=SUMIFS({L(10 + k)}$6:{L(10 + k)}${m1},$C$6:$C${m1},$A{r})", fmt=AMT)
            self.put(ws, r + 1, 1, a); self.put(ws, r + 1, 2, "general ledger")
            for k, at in enumerate(snaps):
                self.put(ws, r + 1, 10 + k, f"={sign}{self.tb_acct(self.TB['close_col'][k], a)}", GREEN, AMT)
                self.check(f"Advances/deposits ledger = GL {a} at {at:%d-%b-%Y}", f"'Advances & Deposits'!{L(10 + k)}{r}-'Advances & Deposits'!{L(10 + k)}{r + 1}")
            r += 3

    def workings(self):
        ws = self.sheet("Workings", [6, 70, 18, 18, 14, 10, 50])
        self.title(ws, "Workings: special calculations recomputed with formulas and compared with the journal")
        self.header(ws, 5, ["#", "Working", "Calculated", "Amount in journal", "Difference", "Status", "Note"])
        r = 6
        self.W = {}
        for i, w in enumerate(self.s["workings"], 1):
            label, expr, expected, jexpr, note = w
            self.put(ws, r, 1, i); self.put(ws, r, 2, label, wrap=True)
            self.put(ws, r, 3, "=" + self.resolve(expr), fmt=AMT)
            if jexpr:
                self.put(ws, r, 4, "=" + self.resolve(jexpr), GREEN, AMT)
                self.put(ws, r, 5, f"=C{r}-D{r}", fmt=AMT); self.put(ws, r, 6, f'=IF(ABS(E{r})<0.005,"OK","DIFF")')
                self.check(f"Working: {label}", f"'Workings'!E{r}")
            else:
                self.put(ws, r, 4, None); self.put(ws, r, 5, None); self.put(ws, r, 6, "info")
            self.put(ws, r, 7, note or "", wrap=True)
            ws.row_dimensions[r].height = 15 * max(2, len(label) // 68 + 1, len(note or "") // 48 + 1)
            self.W[label] = r
            r += 1

    def checks_sheet(self):
        ws = self.sheet("Checks", [6, 76, 18, 10])
        self.title(ws, "Automatic checks - every line must show OK",
                   "These prove the answer key is internally consistent. They do not replace the CA's review of the treatment.")
        self.header(ws, 5, ["#", "Check", "Difference", "Status"])
        r = 6
        for i, (txt, expr) in enumerate(self.checks, 1):
            self.put(ws, r, 1, i); self.put(ws, r, 2, txt, wrap=True); self.put(ws, r, 3, "=" + expr, fmt=AMT)
            self.put(ws, r, 4, f'=IF(ABS(C{r})<0.005,"OK","DIFF")'); r += 1
        self.put(ws, r + 1, 2, "Number of checks not OK", bold=True)
        self.put(ws, r + 1, 4, f'=COUNTIF(D6:D{r - 1},"DIFF")', bold=True)
        self.CHK = f"'Checks'!D{r + 1}"
        ws.freeze_panes = "A6"

    def review_log(self):
        ws = self.sheet("CA Review Log", [6, 14, 18, 60, 60, 14])
        self.title(ws, "Review log - one row per finding (the first row is an example)")
        self.header(ws, 4, ["#", "Sheet", "Event / cell", "Finding (what is wrong and why)", "Correct treatment (with amounts)", "Status"])
        ex = [1, "Events", "E05", "Example only: the VAT on this bill should not be claimed because ...", "Example only: Dr expense 21,240.00 ...", "Example"]
        for i, v in enumerate(ex):
            self.put(ws, 5, 1 + i, v, Font(name=F, size=10, italic=True, color="808080"), wrap=True)
        for rr in range(6, 30):
            for cc in range(1, 7):
                self.put(ws, rr, cc, None, fill=YELLOW)

    def readme_fill(self):
        s = self.s
        ws = self.readme
        ws["A1"] = f"CoreGuard golden company {s['code']} - answer key for chartered accountant review"; ws["A1"].font = TITLE
        ws["A3"] = "STATUS: DRAFT - NOT YET VALIDATED BY A CHARTERED ACCOUNTANT"; ws["A3"].font = RED_B; ws["A3"].fill = DRAFT_FILL
        ws.merge_cells("A3:B3")
        rows = [
            ("Company", f"{s['name']} (fictional). {s['blurb']}"),
            ("Period", f"{s['month_starts'][0]:%d %B %Y} - {s['snapshots'][-1]:%d %B %Y}, inside the 2026/27 financial year (1 April - 31 March)."),
            ("What this is", "The exact accounting result every event must produce. BookOne replays the same events on staging (scenario.v1.json) and "
             "CoreGuard compares BookOne's books with this answer key (expected.v1.json) to the cent."),
            ("How it was prepared", "By an independent integer-cent model written from the Assumptions sheet (prepared with Claude, an AI). It was NOT "
             "produced by running BookOne. Every total in this workbook is a formula over the Journal sheet."),
            ("What we ask the CA", "1) Read the Assumptions sheet and answer the CA questions.  2) On the Events sheet, mark each event Agree / "
             "Disagree / Query.  3) Check the journals, statements, VAT, workings and ledgers.  4) Record findings in the CA Review Log.  5) Sign below."),
            ("Colour legend", "Blue text = hard-coded input or expected answer.  Black = formula.  Green = formula linking another sheet.  "
             "Yellow = for the CA to fill in.  Purple (Events) = BookOne module the event needs that is not built yet."),
            ("Number of checks not OK", f"={self.CHK}"),
            ("Sheets", " | ".join(n for n in self.wb.sheetnames)),
            ("After sign-off", "The developer copies the CA's corrections into the model, regenerates expected.v1.json and this workbook, sets "
             "answerKey.status to 'signed' with the CA's name and date, and commits with the trailer 'CoreGuard-Expected-Change'. A changed answer "
             "after sign-off is a new version (v2)."),
        ]
        r = 5
        for k, v in rows:
            self.put(ws, r, 1, k, bold=True); self.put(ws, r, 2, v, wrap=True)
            if k == "Number of checks not OK":
                ws.cell(row=r, column=2).font = Font(name=F, size=10, bold=True, color="C00000")
            ws.row_dimensions[r].height = 15 * max(1, len(str(v)) // 95 + 1)
            r += 1
        r += 1
        self.note(ws, r, 1, "CHARTERED ACCOUNTANT SIGN-OFF"); r += 1
        for k in ["Name", "CA Sri Lanka membership no.", "Firm", "Date reviewed", "Overall verdict (Approved / Approved with corrections / Not approved)",
                  "Scope limits or remarks", "Signature"]:
            self.put(ws, r, 1, k, bold=True, wrap=True); self.put(ws, r, 2, None, fill=YELLOW)
            ws.row_dimensions[r].height = 45 if k.startswith(("Overall", "Scope")) else 22; r += 1
        r += 1
        self.put(ws, r, 1, "Version", bold=True)
        self.put(ws, r, 2, "v1 draft, prepared 28 November 2026. Files: scenario.v1.json, expected.v1.json, expected.v1.xlsx (this file).", wrap=True)


def build_workbook(spec, path):
    return WB(spec).build(path)
