"""Writes ../rules.v1.json: every rule id (SL-07, HT-01 ...) with its title, text and source, read from the model files.
The expert review screens show these next to each event. Run: python rules_json.py"""
import ast, json, pathlib, re

HERE = pathlib.Path(__file__).parent
RID = re.compile(r"^[A-Z]{2,3}-\d{2}$")
rules = {}
for f in sorted(HERE.glob("*.py")):
    for node in ast.walk(ast.parse(f.read_text(encoding="utf-8"))):
        if not isinstance(node, ast.Tuple) or len(node.elts) < 3:
            continue
        vals = [e.value if isinstance(e, ast.Constant) else None for e in node.elts]
        if not all(isinstance(v, str) for v in vals[:3]) or not RID.match(vals[0]):
            continue
        if len(vals[2]) < 15:  # a product row (code, name, unit, ...)
            continue
        if RID.match(vals[1] or ""):
            continue  # a CA question tuple (id, rule, question, events)
        rules.setdefault(vals[0], dict(id=vals[0], title=vals[1], text=vals[2],
                                        source=vals[3] if len(vals) > 3 and isinstance(vals[3], str) else ""))
out = HERE.parent / "rules.v1.json"
out.write_text(json.dumps(dict(schema="bookone.coreguard.golden.rules/1", rules=[rules[k] for k in sorted(rules)]),
                          indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
print(len(rules), "rules ->", out)
