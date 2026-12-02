"""Build scenario.v1.json, expected.v1.json and expected.v1.xlsx for every golden company.

Usage:  python3 build_all.py            (all companies)
        ONLY=GC-004 python3 build_all.py
This is the independent answer-key model. It must never import BookOne code.
"""
import json, os, subprocess, sys, importlib
import greport, wbgen

ROOT = os.environ.get("GOLDEN_ROOT", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# Optional: a LibreOffice recalculation script that prints JSON {status,total_formulas,total_errors}. Without it the workbook
# is written with formulas only (Excel calculates them on open) and the workbook-vs-JSON comparison is skipped.
RECALC = os.environ.get("RECALC_SCRIPT")
from openpyxl import load_workbook

SPECS = [("spec_gc001_002", "spec_gc001"), ("spec_gc001_002", "spec_gc002")] + [(f"gc{n:03d}", "spec") for n in range(3, 13)]
for extra in sys.argv[1:]:
    SPECS.append(tuple(extra.split(":")))
only = os.environ.get("ONLY")


def labels(ws, col=1):
    out = {}
    for r in range(1, ws.max_row + 1):
        v = ws.cell(r, col).value
        if isinstance(v, str):
            out.setdefault(v.strip(), []).append(r)
    return out


def verify(spec, exp, path):
    wb = load_workbook(path, data_only=True)
    errs, n = [], 0

    def cmp(lbl, w, j):
        nonlocal n
        n += 1
        if round((w or 0) * 100) != j:
            errs.append((lbl, w, j))
    chk = wb["Checks"]
    bad = [chk.cell(r, 2).value for r in range(6, chk.max_row + 1) if chk.cell(r, 4).value == "DIFF"]
    snaps = list(exp["snapshots"])
    ws = wb["Trial Balance"]
    for i, a in enumerate(spec["chart"]):
        for k, s in enumerate(snaps):
            tb = exp["snapshots"][s]["trialBalance"][a[0]]
            cmp(f"TB {a[0]} {s} Dr", ws.cell(6 + i, 4 + 2 * k).value, tb["debit"])
            cmp(f"TB {a[0]} {s} Cr", ws.cell(6 + i, 5 + 2 * k).value, tb["credit"])
    ws = wb["Statements"]; lb = labels(ws)
    for k, s in enumerate(snaps):
        for name, val in exp["snapshots"][s]["profitOrLossMonth"].items():
            cmp(f"P&L {name} {s}", ws.cell(lb[name][0], 2 + k).value, val)
        for name, val in exp["snapshots"][s]["financialPosition"].items():
            if name not in lb:
                assert val == 0, name; continue
            cmp(f"SoFP {name} {s}", ws.cell(lb[name][-1] if name == "Owner drawings" else lb[name][0], 2 + k).value, val)
    ws = wb["Cash Flow"]; lb = labels(ws)
    for k, s in enumerate(snaps):
        for name, val in exp["snapshots"][s]["cashFlowMonth"].items():
            cmp(f"CF {name} {s}", ws.cell(lb[name][0], 2 + k).value, val)
    if "VAT" in wb.sheetnames:
        ws = wb["VAT"]; lb = labels(ws, 6)
        for k, s in enumerate(snaps):
            vm = exp["snapshots"][s]["vatMonth"]
            cmp(f"VAT out {s}", ws.cell(lb["Total output tax"][0], 10 + k).value, vm["outputTax"])
            cmp(f"VAT in {s}", ws.cell(lb["Total claimable input tax"][0], 10 + k).value, vm["inputTax"])
    if "Workings" in wb.sheetnames:
        ws = wb["Workings"]
        for i, w in enumerate(spec["workings"]):
            if w[2] is not None:
                cmp(f"Working {w[0]}", ws.cell(6 + i, 3).value, w[2])
    return n, errs, bad


def write_readme(spec, folder, scen):
    co = spec["co"]
    mods = {}
    for e, m in co.modules.items():
        mods.setdefault(m, []).append(e)
    rej = [e["id"] for e in scen["events"] if e["expect"]["outcome"] == "rejected"]
    lines = [f"# {spec['code']} {spec['name']}", "",
             "**Status: DRAFT answer key, pending chartered accountant validation.**", "",
             spec["blurb"], "",
             f"- Period: {spec['month_starts'][0]:%d %b %Y} to {spec['snapshots'][-1]:%d %b %Y} (financial year 1 April - 31 March)",
             f"- Events: {len(scen['events'])} ({len(rej)} must be rejected: {', '.join(rej) or 'none'})",
             f"- Questions for the CA: {len(spec.get('questions', []))} (Assumptions sheet)", "",
             "## Files", "",
             "| File | What it is |", "|---|---|",
             "| `scenario.v1.json` | Company setup and the events, in order, as a user would enter them. The replay adapter drives BookOne with it. |",
             "| `expected.v1.json` | The answer key in integer cents: journal per event, rejections, month-end trial balance, statements, cash flow, "
             "aging, stock layers, VAT, advances. |",
             "| `expected.v1.xlsx` | The same answer key as a workbook for the chartered accountant (formulas, checks, sign-off box). |", ""]
    if mods:
        lines += ["## Events that need a BookOne module that is not built yet", "",
                  "These events carry `requiresModule`. The golden suite reports them as *waiting for module* until that module exists; the PR "
                  "that builds the module must make them pass (Rule Zero).", "", "| Module | Events |", "|---|---|"]
        lines += [f"| {m} | {', '.join(ev)} |" for m, ev in mods.items()]
        lines.append("")
    lines += ["## Regenerating", "", "The answer key is produced by the independent model in `../_model` (never by running BookOne). After the CA's "
              "corrections, change the model, run `python3 build_all.py` with `ONLY=" + spec["code"] + "`, and commit with the trailer "
              "`CoreGuard-Expected-Change: <rule change id>`. Once signed, a changed answer is a new version (`*.v2.*`).", ""]
    with open(os.path.join(folder, "README.md"), "w") as f:
        f.write("\n".join(lines))


for mod, fn in SPECS:
    spec = getattr(importlib.import_module(mod), fn)()
    if only and spec["code"] != only:
        continue
    folder = os.path.join(ROOT, spec["folder"])
    scen, exp = greport.export(spec, folder)
    write_readme(spec, folder, scen)
    path = os.path.join(folder, "expected.v1.xlsx")
    nchk = wbgen.build_workbook(spec, path)
    if not RECALC:
        print(f"{spec['code']}: written (no RECALC_SCRIPT set: formulas not evaluated here, comparison skipped)")
        continue
    rc = json.loads(subprocess.run([sys.executable, RECALC, path, "180"], capture_output=True, text=True).stdout)
    n, errs, bad = verify(spec, exp, path)
    print(f"{spec['code']}: events={len(scen['events'])} lines={len(spec['co'].lines)} formulas={rc.get('total_formulas')} "
          f"xlerrors={rc.get('total_errors')} checks={nchk} notOK={len(bad)} compared={n} mismatches={len(errs)}")
    for e in errs[:15]: print("   MISMATCH", e)
    for b in bad[:15]: print("   CHECK DIFF", b)
    if rc.get("status") != "success": print("   RECALC", json.dumps(rc)[:800])
