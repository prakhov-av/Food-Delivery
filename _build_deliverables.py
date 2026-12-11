"""Build deliverables (XLSX + CSV + HTML->PDF) from parsed Revolut rows."""
import json
import re
from datetime import datetime
from decimal import Decimal
from collections import defaultdict

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

BASE = r"C:\Users\offANTI\WebstormProjects\Food-Delivery"
ROWS = json.load(open(BASE + r"\_revolut_rows.json", encoding="utf-8"))

MONTHS = {
    "2026-09": "Сентябрь 2026", "2026-10": "Октябрь 2026",
    "2026-11": "Ноябрь 2026", "2026-12": "Декабрь 2026",
}

def dec(s):
    return Decimal(str(s).replace(".", "").replace(",", "."))

for r in ROWS:
    r["amount_d"] = dec(r["amount"]) if r["amount"] else Decimal("0")
    r["balance_d"] = dec(r["balance"]) if r["balance"] else Decimal("0")
    ref = ""
    party = ""
    for d in r["detail"]:
        if d.startswith("Referenz:"):
            ref = d.split(":", 1)[1].strip()
        elif d.startswith(("Von:", "An:")):
            party = d.split(":", 1)[1].strip()
    r["ref"] = ref
    r["party"] = party
    r["month"] = r["date"][:7]
    r["is_oba"] = r["desc"].startswith("Einzahlung bei Open Banking")

incoming = [r for r in ROWS if r["dir"] == "in"]
oba = [r for r in incoming if r["is_oba"]]
other_in = [r for r in incoming if not r["is_oba"]]

# ---------------------------------------------------------------- helpers
HDR_FILL = PatternFill("solid", fgColor="1F3864")
HDR_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
TITLE_FONT = Font(name="Calibri", size=14, bold=True, color="1F3864")
INPUT_FONT = Font(name="Calibri", size=11, color="0000FF")
FORMULA_FONT = Font(name="Calibri", size=11, color="000000")
BODY_FONT = Font(name="Calibri", size=11)
TOTAL_FONT = Font(name="Calibri", size=11, bold=True)
THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
EUR = '#,##0.00 "€"'

def style_header(ws, row, headers, widths):
    for i, (h, w) in enumerate(zip(headers, widths), start=1):
        c = ws.cell(row=row, column=i, value=h)
        c.fill, c.font, c.border = HDR_FILL, HDR_FONT, BORDER
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.row_dimensions[row].height = 28

def put(ws, r, c, v, font=None, fmt=None, align=None):
    cell = ws.cell(row=r, column=c, value=v)
    cell.font = font or BODY_FONT
    cell.border = BORDER
    if fmt:
        cell.number_format = fmt
    if align:
        cell.alignment = Alignment(horizontal=align, vertical="center")
    return cell

wb = Workbook()

# ============================================================ 1. Пополнения OBA
ws = wb.active
ws.title = "Пополнения (Open Banking)"
ws["A1"] = "Revolut EUR — пополнения счёта (Einzahlung bei Open Banking)"
ws["A1"].font = TITLE_FONT
ws["A2"] = "RUSLAN TULIEI · IBAN LT823250065686373524 · период 01.09.2026 – 01.12.2026 · выписка сформирована 09.12.2026"
ws["A2"].font = Font(name="Calibri", size=10, color="595959")
HDRS = ["Дата", "Описание", "Контрагент", "Сумма, €", "Остаток после операции, €",
        "Референс", "Месяц", "Стр. PDF"]
style_header(ws, 4, HDRS, [12, 30, 42, 14, 20, 22, 16, 9])
r = 5
for t in oba:
    put(ws, r, 1, datetime.strptime(t["date"], "%Y-%m-%d"), fmt="DD.MM.YYYY")
    put(ws, r, 2, t["desc"])
    put(ws, r, 3, t["party"] or "—")
    put(ws, r, 4, float(t["amount_d"]), fmt=EUR, align="right")
    put(ws, r, 5, float(t["balance_d"]), fmt=EUR, align="right")
    put(ws, r, 6, t["ref"] or "—")
    put(ws, r, 7, MONTHS[t["month"]])
    put(ws, r, 8, t["page"], align="center")
    r += 1
last_oba = r - 1
put(ws, r, 1, "ИТОГО", font=TOTAL_FONT)
put(ws, r, 2, f"{len(oba)} пополнений", font=TOTAL_FONT)
put(ws, r, 3, "", font=TOTAL_FONT)
put(ws, r, 4, f"=SUM(D5:D{last_oba})", font=FORMULA_FONT, fmt=EUR, align="right")
for c in (5, 6, 7, 8):
    put(ws, r, c, None, font=TOTAL_FONT)
for c in range(1, 9):
    ws.cell(row=r, column=c).fill = PatternFill("solid", fgColor="DDEBF7")
ws.freeze_panes = "A5"
ws.auto_filter.ref = f"A4:H{last_oba}"

# ============================================================ 2. Все входящие
ws2 = wb.create_sheet("Все входящие")
ws2["A1"] = "Revolut EUR — все входящие платежи (пополнения + переводы от контрагентов)"
ws2["A1"].font = TITLE_FONT
H2 = ["Дата", "Тип", "Описание", "Контрагент", "Сумма, €", "Остаток после операции, €",
      "Референс", "Месяц", "Стр. PDF"]
style_header(ws2, 4, H2, [12, 26, 30, 42, 14, 20, 22, 16, 9])
r = 5
for t in incoming:
    typ = "Пополнение (Open Banking)" if t["is_oba"] else "Перевод от контрагента"
    put(ws2, r, 1, datetime.strptime(t["date"], "%Y-%m-%d"), fmt="DD.MM.YYYY")
    put(ws2, r, 2, typ)
    put(ws2, r, 3, t["desc"])
    put(ws2, r, 4, t["party"] or "—")
    put(ws2, r, 5, float(t["amount_d"]), fmt=EUR, align="right")
    put(ws2, r, 6, float(t["balance_d"]), fmt=EUR, align="right")
    put(ws2, r, 7, t["ref"] or "—")
    put(ws2, r, 8, MONTHS[t["month"]])
    put(ws2, r, 9, t["page"], align="center")
    r += 1
last_in = r - 1
put(ws2, r, 1, "ИТОГО", font=TOTAL_FONT)
put(ws2, r, 2, f"{len(incoming)} входящих операций", font=TOTAL_FONT)
put(ws2, r, 3, "", font=TOTAL_FONT)
put(ws2, r, 4, "", font=TOTAL_FONT)
put(ws2, r, 5, f"=SUM(E5:E{last_in})", font=FORMULA_FONT, fmt=EUR, align="right")
for c in (6, 7, 8, 9):
    put(ws2, r, c, None, font=TOTAL_FONT)
for c in range(1, 10):
    ws2.cell(row=r, column=c).fill = PatternFill("solid", fgColor="DDEBF7")
ws2.freeze_panes = "A5"
ws2.auto_filter.ref = f"A4:I{last_in}"

# ============================================================ 3. Сводка
ws3 = wb.create_sheet("Сводка")
ws3["A1"] = "Сводка по месяцам и сверка с выпиской"
ws3["A1"].font = TITLE_FONT
ws3["A2"] = "Все суммы в таблице — живые формулы по листу «Все входящие»."
ws3["A2"].font = Font(name="Calibri", size=10, color="595959")
style_header(ws3, 4, ["Месяц", "Пополнения Open Banking, €", "Переводы от контрагентов, €",
                      "Все входящие, €", "Кол-во входящих", "Кол-во пополнений"],
             [20, 26, 28, 18, 18, 18])
IN = "'Все входящие'"
r = 5
for m in sorted(MONTHS):
    put(ws3, r, 1, MONTHS[m])
    put(ws3, r, 2, f'=SUMIFS({IN}!$E$5:$E${last_in},{IN}!$H$5:$H${last_in},$A{r},{IN}!$B$5:$B${last_in},"Пополнение (Open Banking)")',
        font=FORMULA_FONT, fmt=EUR, align="right")
    put(ws3, r, 3, f'=SUMIFS({IN}!$E$5:$E${last_in},{IN}!$H$5:$H${last_in},$A{r},{IN}!$B$5:$B${last_in},"Перевод от контрагента")',
        font=FORMULA_FONT, fmt=EUR, align="right")
    put(ws3, r, 4, f"=B{r}+C{r}", font=FORMULA_FONT, fmt=EUR, align="right")
    put(ws3, r, 5, f'=COUNTIFS({IN}!$H$5:$H${last_in},$A{r})', font=FORMULA_FONT, align="right")
    put(ws3, r, 6, f'=COUNTIFS({IN}!$H$5:$H${last_in},$A{r},{IN}!$B$5:$B${last_in},"Пополнение (Open Banking)")',
        font=FORMULA_FONT, align="right")
    r += 1
last_sum = r - 1
put(ws3, r, 1, "ИТОГО", font=TOTAL_FONT)
for c, col in [(2, "B"), (3, "C"), (4, "D")]:
    put(ws3, r, c, f"=SUM({col}5:{col}{last_sum})", font=FORMULA_FONT, fmt=EUR, align="right")
for c, col in [(5, "E"), (6, "F")]:
    put(ws3, r, c, f"=SUM({col}5:{col}{last_sum})", font=FORMULA_FONT, align="right")
for c in range(1, 7):
    ws3.cell(row=r, column=c).fill = PatternFill("solid", fgColor="DDEBF7")

r += 3
put(ws3, r, 1, "Сверка с шапкой выписки", font=Font(name="Calibri", size=12, bold=True, color="1F3864"))
r += 1
style_header(ws3, r, ["Показатель", "По выписке (Revolut)", "Из файла", "Разница"],
             [34, 22, 18, 14])
r += 1
checks = [
    ("Открытый остаток на 01.09.2026, €", 1150.87, None),
    ("Приход (Geldeingang), €", 4687.82, f"=D{last_sum + 1}"),
    ("Расход (Geldausgang), €", 5724.73, None),
    ("Закрытый остаток на 01.12.2026, €", 113.96, None),
]
first_check = r
for name, stmt_val, formula in checks:
    put(ws3, r, 1, name)
    put(ws3, r, 2, stmt_val, font=INPUT_FONT, fmt=EUR, align="right")
    if formula:
        put(ws3, r, 3, formula, font=FORMULA_FONT, fmt=EUR, align="right")
        put(ws3, r, 4, f"=ROUND(C{r}-B{r},2)", font=FORMULA_FONT, fmt=EUR, align="right")
    else:
        put(ws3, r, 3, "—")
        put(ws3, r, 4, "—")
    r += 1
r += 1
put(ws3, r, 1, "Контроль: сумма входящих = «Приход» в шапке выписки → разница должна быть 0,00 €",
    font=Font(name="Calibri", size=10, color="595959"))

# ============================================================ 4. Все операции
ws4 = wb.create_sheet("Все операции")
ws4["A1"] = "Revolut EUR — полный список операций по выписке (183 строки)"
ws4["A1"].font = TITLE_FONT
style_header(ws4, 3, ["Дата", "Описание", "Приход, €", "Расход, €", "Остаток, €",
                      "Детали", "Стр. PDF"], [12, 32, 14, 14, 14, 60, 9])
r = 4
for t in ROWS:
    put(ws4, r, 1, datetime.strptime(t["date"], "%Y-%m-%d"), fmt="DD.MM.YYYY")
    put(ws4, r, 2, t["desc"])
    if t["dir"] == "in":
        put(ws4, r, 3, float(t["amount_d"]), fmt=EUR, align="right")
        put(ws4, r, 4, None)
    elif t["dir"] == "out":
        put(ws4, r, 3, None)
        put(ws4, r, 4, float(t["amount_d"]), fmt=EUR, align="right")
    else:
        put(ws4, r, 3, None)
        put(ws4, r, 4, None)
    put(ws4, r, 5, float(t["balance_d"]), fmt=EUR, align="right")
    put(ws4, r, 6, " | ".join(t["detail"]) if t["detail"] else "")
    put(ws4, r, 7, t["page"], align="center")
    r += 1
last_all = r - 1
put(ws4, r, 1, "ИТОГО", font=TOTAL_FONT)
put(ws4, r, 2, "183 операции", font=TOTAL_FONT)
put(ws4, r, 3, f"=SUM(C4:C{last_all})", font=FORMULA_FONT, fmt=EUR, align="right")
put(ws4, r, 4, f"=SUM(D4:D{last_all})", font=FORMULA_FONT, fmt=EUR, align="right")
put(ws4, r, 5, None, font=TOTAL_FONT)
put(ws4, r, 6, None, font=TOTAL_FONT)
put(ws4, r, 7, None, font=TOTAL_FONT)
for c in range(1, 8):
    ws4.cell(row=r, column=c).fill = PatternFill("solid", fgColor="DDEBF7")
ws4.freeze_panes = "A4"
ws4.auto_filter.ref = f"A3:G{last_all}"

# ============================================================ 5. Набор на 650 €
chosen = json.load(open(BASE + r"\_chosen650.json", encoding="utf-8"))["chosen"]
ws5 = wb.create_sheet("Набор на 650 €")
ws5["A1"] = "Подборка пополнений ровно на 650,00 € (5 операций Open Banking)"
ws5["A1"].font = TITLE_FONT
ws5["A2"] = ("В выписке операции на 650,00 € нет — операций ровно 650,00 € в документе не существует. "
             "Ниже подобраны пополнения, которые в сумме дают ровно 650,00 €.")
ws5["A2"].font = Font(name="Calibri", size=10, color="595959")
style_header(ws5, 4, ["Дата", "Описание", "Контрагент", "Сумма, €", "Остаток после операции, €",
                      "Референс", "Стр. PDF"], [12, 30, 42, 14, 20, 22, 9])
r = 5
for t in chosen:
    put(ws5, r, 1, datetime.strptime(t["date_iso"], "%Y-%m-%d"), fmt="DD.MM.YYYY")
    put(ws5, r, 2, t["desc"])
    put(ws5, r, 3, t["party"] or "—")
    put(ws5, r, 4, t["amount_num"], fmt=EUR, align="right")
    put(ws5, r, 5, t["balance_num"], fmt=EUR, align="right")
    put(ws5, r, 6, t["ref"] or "—")
    put(ws5, r, 7, int(t["page"]), align="center")
    r += 1
last650 = r - 1
put(ws5, r, 1, "ИТОГО", font=TOTAL_FONT)
put(ws5, r, 2, f"{len(chosen)} пополнений", font=TOTAL_FONT)
put(ws5, r, 3, "", font=TOTAL_FONT)
put(ws5, r, 4, f"=SUM(D5:D{last650})", font=FORMULA_FONT, fmt=EUR, align="right")
for c in (5, 6, 7):
    put(ws5, r, c, None, font=TOTAL_FONT)
for c in range(1, 8):
    ws5.cell(row=r, column=c).fill = PatternFill("solid", fgColor="DDEBF7")
r += 2
put(ws5, r, 1, "Проверка: =ROUND(D{0}-650,2) должно дать 0".format(last650 + 1), font=Font(name="Calibri", size=10, color="595959"))
put(ws5, r, 4, f"=ROUND(D{last650 + 1}-650,2)", font=FORMULA_FONT, fmt=EUR, align="right")

XLSX = BASE + r"\Revolut_Popolneniya_2026-09_2026-12.xlsx"
wb.save(XLSX)
print("saved:", XLSX)

# expected values for verification
exp_oba = sum(t["amount_d"] for t in oba)
exp_in = sum(t["amount_d"] for t in incoming)
exp_out = sum(t["amount_d"] for t in ROWS if t["dir"] == "out")
print("expected: oba rows", len(oba), "sum", exp_oba)
print("expected: incoming rows", len(incoming), "sum", exp_in)
print("expected: outgoing sum", exp_out, "closing", ROWS[-1]["balance"])

# ---------------------------------------------------------------- CSV
import csv
with open(BASE + r"\Revolut_Popolneniya.csv", "w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f, delimiter=";")
    w.writerow(["Дата", "Описание", "Контрагент", "Сумма EUR", "Остаток после операции EUR",
                "Референс", "Месяц", "Стр. PDF"])
    for t in oba:
        w.writerow([datetime.strptime(t["date"], "%Y-%m-%d").strftime("%d.%m.%Y"), t["desc"],
                    t["party"], f"{t['amount_d']:.2f}".replace(".", ","), t["balance"], t["ref"],
                    MONTHS[t["month"]], t["page"]])
    w.writerow(["ИТОГО", f"{len(oba)} пополнений", "", f"{exp_oba:.2f}".replace(".", ","), "", "", "", ""])
print("saved csv")

# ---------------------------------------------------------------- CSV for the 650 set
with open(BASE + r"\Revolut_650_set.csv", "w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f, delimiter=";")
    w.writerow(["Дата", "Описание", "Контрагент", "Сумма EUR", "Остаток после операции EUR",
                "Референс", "Стр. PDF"])
    tot = Decimal("0")
    for t in chosen:
        tot += Decimal(str(t["amount_num"]))
        w.writerow([datetime.strptime(t["date_iso"], "%Y-%m-%d").strftime("%d.%m.%Y"), t["desc"],
                    t["party"], f'{t["amount_num"]:.2f}'.replace(".", ","), t["balance_num"], t["ref"], t["page"]])
    w.writerow(["ИТОГО", f"{len(chosen)} пополнений", "", f"{tot:.2f}".replace(".", ","), "", "", ""])
print("saved csv 650 set, total:", tot)

# ---------------------------------------------------------------- HTML for PDF
def fmt_eur(d):
    return f"{d:,.2f}".replace(",", " ").replace(".", ",")

months_sorted = sorted(MONTHS)
html_rows = []
for m in months_sorted:
    sub = [t for t in oba if t["month"] == m]
    if not sub:
        continue
    html_rows.append(f'<tr class="month"><td colspan="5">{MONTHS[m]} — {len(sub)} пополнений</td>'
                     f'<td class="num">{fmt_eur(sum(t["amount_d"] for t in sub))} €</td></tr>')
    for t in sub:
        html_rows.append(
            f'<tr><td>{datetime.strptime(t["date"], "%Y-%m-%d").strftime("%d.%m.%Y")}</td>'
            f'<td>{t["desc"]}</td>'
            f'<td class="party">{t["party"]}</td>'
            f'<td class="num">{fmt_eur(t["amount_d"])} €</td>'
            f'<td class="num">{fmt_eur(t["balance_d"])} €</td></tr>')

html = f"""<!DOCTYPE html>
<html lang="ru"><head><meta charset="utf-8">
<style>
  @page {{ size: A4 landscape; margin: 14mm 12mm; }}
  body {{ font-family: "Segoe UI", Arial, sans-serif; color:#1a1a1a; font-size: 10px; margin:0; }}
  h1 {{ font-size: 17px; margin:0 0 2px; color:#1F3864; }}
  .sub {{ color:#666; font-size: 10px; margin-bottom: 10px; }}
  .card {{ border:1px solid #d9d9d9; border-radius:8px; padding:10px 14px; margin-bottom:12px;
           display:flex; gap:28px; background:#fafafa; }}
  .card b {{ display:block; font-size:9px; text-transform:uppercase; color:#888; letter-spacing:.4px; }}
  .card span {{ font-size:14px; font-weight:600; color:#1F3864; }}
  table {{ width:100%; border-collapse:collapse; }}
  th {{ background:#1F3864; color:#fff; text-align:left; padding:6px 8px; font-weight:600; font-size:10px; }}
  td {{ padding:5px 8px; border-bottom:1px solid #eee; vertical-align:top; }}
  .num {{ text-align:right; white-space:nowrap; }}
  .party {{ color:#666; font-size:9px; }}
  tr.month td {{ background:#DDEBF7; font-weight:700; color:#1F3864; padding:5px 8px; }}
  tr.total td {{ background:#1F3864; color:#fff; font-weight:700; font-size:11px; }}
  .note {{ color:#777; font-size:9px; margin-top:10px; line-height:1.5; }}
</style></head><body>
<h1>Revolut EUR — пополнения счёта (Einzahlung bei Open Banking)</h1>
<div class="sub">RUSLAN TULIEI · IBAN LT823250065686373524 · BIC REVOLT21 · выписка сформирована 09.12.2026 · Unnaer Str. 50, 04720 Döbeln</div>
<div class="card">
  <div><b>Период</b><span>01.09.2026 – 01.12.2026</span></div>
  <div><b>Пополнений</b><span>{len(oba)}</span></div>
  <div><b>Сумма пополнений</b><span>{fmt_eur(exp_oba)} €</span></div>
  <div><b>Все входящие платежи</b><span>{fmt_eur(exp_in)} €</span></div>
  <div><b>Остаток на 01.12.2026</b><span>113,96 €</span></div>
</div>
<table>
  <thead><tr><th>Дата</th><th>Описание</th><th>Контрагент</th><th style="text-align:right">Сумма</th>
  <th style="text-align:right">Остаток после операции</th></tr></thead>
  <tbody>
  {''.join(html_rows)}
  <tr class="total"><td colspan="3">ИТОГО — {len(oba)} пополнений</td>
  <td class="num">{fmt_eur(exp_oba)} €</td><td></td></tr>
  </tbody>
</table>
<div class="note">Источник: EUR-Kontoauszug, Revolut Bank UAB, сформирован 09.12.2026 (11 стр.). В таблице только операции списания
«Einzahlung bei Open Banking» (пополнения через Open Banking). Прочие входящие переводы от контрагентов
(DANIELS GONCARONOKS, OLHA SLABKA, Grx, Skin и др.) в таблицу не включены — полный список операций и сводка по месяцам — в файле Excel.</div>
</body></html>"""

open(BASE + r"\_revolut_report.html", "w", encoding="utf-8").write(html)
print("saved html")
