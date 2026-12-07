"""Scores PDF to Excel output against the cells make_cases.py expected.

    python3 check.py CASE_DIR      (after run.mjs has written <name>.xlsx for each case)
"""
import glob, json, os, sys, warnings
import openpyxl
warnings.filterwarnings('ignore')

def norm(v):
    if v == '' or v is None: return None
    if isinstance(v, float) and v.is_integer(): return int(v)
    return v

total_bad = 0
for case in sorted(glob.glob(os.path.join(sys.argv[1], '*.json'))):
    name = os.path.basename(case)[:-5]
    xl = case[:-5] + '.xlsx'
    if not os.path.exists(xl):
        print(f'{name:24} NO OUTPUT'); total_bad += 1; continue
    want = json.load(open(case))
    wb = openpyxl.load_workbook(xl)
    got = [[[norm(c) for c in r] for r in ws.iter_rows(values_only=True)] for ws in wb]
    firsts = {str(r[0]) for s in want for r in s}
    # Titles and notes around a table are fine: drop lone-cell rows the table doesn't have.
    got = [[r for r in s if sum(c is not None for c in r) > 1 or str(next((c for c in r if c is not None), '')) in firsts] for s in got]
    bad = cells = 0
    for ws, gs in zip(want, got):
        for i, wr in enumerate(ws):
            gr = gs[i] if i < len(gs) else []
            for j, wv in enumerate(wr):
                cells += 1
                gv = gr[j] if j < len(gr) else None
                if norm(wv) != gv:
                    bad += 1
                    if bad <= 3: print(f'   {name} r{i+1}c{j+1}: want {wv!r} got {gv!r}')
    extra = sum(len(s) for s in got) - sum(len(s) for s in want)
    sheets = f'{len(got)} sheet(s), want {len(want)}'
    ok = bad == 0 and extra == 0 and len(got) == len(want)
    total_bad += not ok
    print(f'{name:24} {"OK " if ok else "BAD"} {cells - bad}/{cells} cells right, {extra:+d} rows, {sheets}')
sys.exit(1 if total_bad else 0)
