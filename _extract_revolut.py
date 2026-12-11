"""Parse Revolut EUR statement PDF into structured transactions (direction via balance deltas)."""
import re
import json
from decimal import Decimal
from pypdf import PdfReader

PDF = r"C:\Users\offANTI\.minimax\v2\assets\2026\12\10\11-58-14-667-asset_20261210-115814-667_accb5650f702_5007382e-Revolut.pdf"
OUT = r"C:\Users\offANTI\WebstormProjects\Food-Delivery"

reader = PdfReader(PDF)
pages = [p.extract_text() for p in reader.pages]

ROW_RE = re.compile(r"^(\d{2})\.(\d{2})\.(\d{4})\s+(.*)$")
AMT_RE = re.compile(r"(\d{1,3}(?:\.\d{3})*,\d{2})€")
OPENING = Decimal("1150.87")

rows = []
for pno, text in enumerate(pages, 1):
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line:
            continue
        m = ROW_RE.match(line)
        if m:
            date = f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
            rest = m.group(4)
            amts = AMT_RE.findall(rest)
            # description = text before the first amount
            first = AMT_RE.search(rest)
            desc = rest[: first.start()].strip() if first else rest.strip()
            rows.append({
                "page": pno, "date": date, "desc": desc,
                "amount": amts[0] if len(amts) > 0 else None,
                "balance": amts[-1] if amts else None,
                "detail": [], "fee": None, "net": None,
            })
            continue
        if not rows:
            continue
        if line.startswith("Gebühr:"):
            nums = AMT_RE.findall(line)
            if len(nums) >= 2:
                rows[-1]["fee"] = nums[0]
                rows[-1]["net"] = nums[1]
            continue
        if line.startswith(("Referenz:", "An:", "Von:", "Karte:", "Revolut Kurs:")):
            rows[-1]["detail"].append(line)
            continue

def dec(s):
    if not s:
        return None
    return Decimal(s.replace(".", "").replace(",", "."))

# classify direction by balance delta
prev = OPENING
for r in rows:
    bal = dec(r["balance"])
    amt = dec(r["amount"])
    r["balance_d"] = bal
    r["amount_d"] = amt
    if bal is None or amt is None:
        r["dir"] = "?"
        continue
    delta = bal - prev
    if delta == amt:
        r["dir"] = "in"
    elif delta == -amt:
        r["dir"] = "out"
    elif r["net"] is not None and delta == dec(r["net"]) * -1:
        r["dir"] = "out"
    else:
        r["dir"] = f"?delta={delta}"
    prev = bal

tot_in = sum((r["amount_d"] for r in rows if r["dir"] == "in"), Decimal("0"))
tot_out = sum((r["amount_d"] for r in rows if r["dir"] == "out"), Decimal("0"))
unknown = [r for r in rows if r["dir"] not in ("in", "out")]

print(f"rows={len(rows)} in={tot_in} out={tot_out} closing={rows[-1]['balance']}")
print(f"statement: in=4687.82 out=5724.73 closing=113.96 opening=1150.87")
print(f"unknown rows: {len(unknown)}")
for r in unknown[:20]:
    print("  ?", r["date"], r["desc"], r["amount"], r["balance"], r["dir"])

with open(OUT + r"\_revolut_rows.json", "w", encoding="utf-8") as f:
    json.dump([{k: (str(v) if isinstance(v, Decimal) else v) for k, v in r.items()} for r in rows],
              f, ensure_ascii=False, indent=1)

# month summary of incoming
from collections import defaultdict
m_in = defaultdict(Decimal)
m_cnt = defaultdict(int)
for r in rows:
    if r["dir"] == "in":
        m_in[r["date"][:7]] += r["amount_d"]
        m_cnt[r["date"][:7]] += 1
print("\nIncoming by month:")
for k in sorted(m_in):
    print(f"  {k}: {m_in[k]}  ({m_cnt[k]} tx)")
print("\nAll incoming rows:")
for r in rows:
    if r["dir"] == "in":
        print(f"  {r['date']}  {r['amount']:>9}  {r['desc'][:42]:<42} balance={r['balance']}")
