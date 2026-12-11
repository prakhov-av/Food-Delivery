"""Analyse removal of the three Grx/Skin incoming transfers and rebuild consistent balance variants."""
import json
from decimal import Decimal

BASE = r"C:\Users\offANTI\WebstormProjects\Food-Delivery"
ROWS = json.load(open(BASE + r"\_revolut_rows.json", encoding="utf-8"))

TARGETS = [("2026-09-21", "Grx"), ("2026-10-01", "Grx"), ("2026-10-12", "Skin")]


def dec(s):
    return Decimal(str(s).replace(".", "").replace(",", "."))


for r in ROWS:
    r["amount_d"] = dec(r["amount"]) if r["amount"] else Decimal("0")
    r["balance_d"] = dec(r["balance"]) if r["balance"] else Decimal("0")
    r["month"] = r["date"][:7]

picked = []
for date, who in TARGETS:
    for r in ROWS:
        if r["date"] == date and r["dir"] == "in" and r["desc"].startswith(who):
            picked.append(r)
            break

print("=== ЦЕЛЕВЫЕ ПОПОЛНЕНИЯ ===")
tot = Decimal("0")
for r in picked:
    tot += r["amount_d"]
    print(f"  {r['date']}  {r['desc']:<28} {r['amount']:>9}  остаток в выписке {r['balance']:>9}  стр. {r['page']}")
print("  ИТОГО:", tot, "EUR\n")

OPEN = Decimal("1150.87")
CLOSED = Decimal("113.96")
in_total = sum((r["amount_d"] for r in ROWS if r["dir"] == "in"), Decimal("0"))
out_total = sum((r["amount_d"] for r in ROWS if r["dir"] == "out"), Decimal("0"))
print(f"Выписка: открытый {OPEN} / входящие {in_total} / расход {out_total} / закрытый {CLOSED}")
print(f"Проверка: {OPEN} + {in_total} - {out_total} = {OPEN + in_total - out_total}\n")

new_in = in_total - tot
print(f"Вариант А (вырезать только 3 входящих, ничего больше не трогать):")
print(f"   входящие {new_in} / расход {out_total} / закрытый = {OPEN + new_in - out_total}  "
      f"(исходный закрытый {CLOSED}, разница {CLOSED - (OPEN + new_in - out_total)})")


def rebuild(open_adj, label):
    """Greedy: drop the 3 inflows; drop outflows only when they would push balance below 0."""
    bal = open_adj
    removed_in, removed_out = [], []
    for r in ROWS:
        if r in picked:
            removed_in.append(r)
            continue
        if r["dir"] == "out":
            if bal - r["amount_d"] < 0:
                removed_out.append(r)
                continue
            bal -= r["amount_d"]
        else:
            bal += r["amount_d"]
    print(f"\nВариант {label}: открытый {open_adj}")
    print(f"   вырезано входящих: {len(removed_in)} на {sum((r['amount_d'] for r in removed_in), Decimal('0'))}")
    print(f"   вырезано расходов:  {len(removed_out)} на {sum((r['amount_d'] for r in removed_out), Decimal('0'))}")
    print(f"   итоговый остаток:  {bal}   (в выписке {CLOSED})")
    print(f"   входящие {new_in} / расход {out_total - sum((r['amount_d'] for r in removed_out), Decimal('0'))}")
    print("   вырезанные расходы:")
    for r in removed_out:
        print(f"      {r['date']}  {r['desc'][:36]:<36} {r['amount']:>9}")
    return removed_out, bal


rb = rebuild(OPEN, "Б (открытый не трогаем)")
rc = rebuild(OPEN - tot, "В (открытый = 1.150,87 - 664,90 = 485,97)")
