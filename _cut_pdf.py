"""Cut transaction rows out of the original Revolut PDF as cropped page fragments."""
import io
import json
import re
from decimal import Decimal
from collections import defaultdict
from itertools import combinations

from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

pdfmetrics.registerFont(TTFont("Arial", r"C:\Windows\Fonts\arial.ttf"))
pdfmetrics.registerFont(TTFont("Arial-Bold", r"C:\Windows\Fonts\arialbd.ttf"))
pdfmetrics.registerFont(TTFont("Arial-Italic", r"C:\Windows\Fonts\ariali.ttf"))

BASE = r"C:\Users\offANTI\WebstormProjects\Food-Delivery"
PDF = r"C:\Users\offANTI\.minimax\v2\assets\2026\12\10\11-58-14-667-asset_20261210-115814-667_accb5650f702_5007382e-Revolut.pdf"
EUR = "\u20ac"

reader = PdfReader(PDF)

# ---------- 1. collect text with coordinates ----------
page_lines = []
for page in reader.pages:
    chunks = []

    def visitor(text, cm, tm, font_dict, font_size, _chunks=chunks):
        if text and text.strip():
            _chunks.append((round(tm[5], 1), round(tm[4], 1), text))

    page.extract_text(visitor_text=visitor)
    groups = defaultdict(list)
    for y, x, t in chunks:
        key = next((k for k in groups if abs(k - y) < 2.0), y)
        groups[key].append((x, t))
    lines = []
    for y, items in groups.items():
        items.sort(key=lambda it: it[0])
        text = "".join(t for _, t in items).strip()
        if text:
            lines.append({"y": y, "x0": min(x for x, _ in items), "text": text})
    lines.sort(key=lambda l: -l["y"])
    page_lines.append(lines)

# ---------- 2. locate transaction blocks ----------
DATE_RE = re.compile(r"^\d{2}\.\d{2}\.\d{4}")
AMT_RE = re.compile(r"(\d{1,3}(?:\.\d{3})*,\d{2})" + EUR)
DETAIL_PREFIX = ("Referenz:", "An:", "Von:", "Karte:", "Geb\u00fchr:", "Revolut Kurs:")

blocks = []
for pi, lines in enumerate(page_lines, 1):
    i = 0
    while i < len(lines):
        if DATE_RE.match(lines[i]["text"]):
            head = lines[i]
            j = i + 1
            detail = []
            while j < len(lines) and not DATE_RE.match(lines[j]["text"]):
                t = lines[j]["text"]
                if t.startswith(DETAIL_PREFIX):
                    detail.append(lines[j])
                else:
                    break
                j += 1
            blocks.append({
                "page": pi, "row": head["text"],
                "detail": [d["text"] for d in detail],
                "top": head["y"],
                "bottom": min([head["y"]] + [d["y"] for d in detail]),
            })
            i = j
            continue
        i += 1

print("blocks found:", len(blocks))


def dec(s):
    return Decimal(s.replace(".", "").replace(",", "."))


oba_blocks = []
for b in blocks:
    if "Einzahlung bei Open Banking" in b["row"]:
        nums = AMT_RE.findall(b["row"])
        if len(nums) >= 2:
            b["date"] = b["row"][:10]
            b["amount"] = dec(nums[0])
            b["balance"] = dec(nums[1])
            b["ref"] = next((d.split(":", 1)[1].strip() for d in b["detail"] if d.startswith("Referenz:")), "")
            b["party"] = next((d.split(":", 1)[1].strip() for d in b["detail"] if d.startswith(("Von:", "An:"))), "")
            b["desc"] = re.sub(r"^\d{2}\.\d{2}\.\d{4}\s*", "", re.sub(r"(\s*\d{1,3}(?:\.\d{3})*,\d{2}" + EUR + r")+\s*$", "", b["row"]).strip())
            oba_blocks.append(b)

print("OBA blocks:", len(oba_blocks), "sum:", sum(b["amount"] for b in oba_blocks))
assert len(oba_blocks) == 48, len(oba_blocks)

# ---------- 3. pick a subset summing to exactly 650.00 ----------
TARGET = Decimal("650.00")
cands = []
for k in range(1, 8):
    for idx in combinations(range(len(oba_blocks)), k):
        if sum((oba_blocks[i]["amount"] for i in idx), Decimal("0")) == TARGET:
            cands.append(idx)
    if cands:
        break


def rank(idx):
    return (idx[0], -max(oba_blocks[i]["amount"] for i in idx), len(idx))


cands.sort(key=rank)
chosen = list(cands[0])
print("chosen 650 set:", [(oba_blocks[i]["date"], str(oba_blocks[i]["amount"])) for i in chosen])

# ---------- 4. build cut-out PDF ----------
def eur(v):
    return f"{v:,.2f}".replace(",", "\u00a0").replace(".", ",") + " \u20ac"


def build_cover_pages(target_blocks, title, subtitle, notes, per_page=28):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=landscape(A4))
    W, H = landscape(A4)
    chunks = [target_blocks[i:i + per_page] for i in range(0, len(target_blocks), per_page)]
    for pi, chunk in enumerate(chunks):
        c.setFont("Arial-Bold", 15)
        c.setFillColorRGB(0.12, 0.22, 0.39)
        c.drawString(36, H - 60, title if pi == 0 else title + " (продолжение)")
        c.setFont("Arial", 8.5)
        c.setFillColorRGB(0.42, 0.42, 0.42)
        c.drawString(36, H - 74, subtitle)
        y = H - 110
        c.setFont("Arial-Bold", 8.5)
        c.setFillColorRGB(0.12, 0.22, 0.39)
        c.drawString(36, y, "Дата          Описание                                          Сумма        Остаток        Стр.")
        y -= 15
        c.setFont("Arial", 8.5)
        c.setFillColorRGB(0, 0, 0)
        for b in chunk:
            c.drawString(36, y, f"{b['date']}   {b['desc'][:38]:<38} {eur(b['amount']):>10} {eur(b['balance']):>12}      {b['page']}")
            y -= 14
        if chunk is chunks[-1]:
            total = sum(b["amount"] for b in target_blocks)
            c.setFont("Arial-Bold", 10)
            c.setFillColorRGB(0.12, 0.22, 0.39)
            c.drawString(36, y - 6, f"ИТОГО: {len(target_blocks)} пополнений на {eur(total)}")
        c.setFont("Arial", 7)
        c.setFillColorRGB(0.45, 0.45, 0.45)
        if pi == len(chunks) - 1:
            for n, line in enumerate(notes):
                c.drawString(36, 52 - n * 11, line)
        c.showPage()
    c.save()
    buf.seek(0)
    return PdfReader(buf).pages


def cut_pdf(target_blocks, out_path, title, subtitle, notes):
    writer = PdfWriter()
    for pg in build_cover_pages(target_blocks, title, subtitle, notes):
        writer.add_page(pg)
    for b in target_blocks:
        src = reader.pages[b["page"] - 1]
        top = b["top"] + 13
        bottom = b["bottom"] - 13
        newpage = writer.add_page(src)
        newpage.mediabox = RectangleObject([0, bottom, src.mediabox.width, top])
        newpage.cropbox = RectangleObject([0, bottom, src.mediabox.width, top])
    with open(out_path, "wb") as f:
        writer.write(f)
    return out_path


out650 = cut_pdf(
    [oba_blocks[i] for i in chosen],
    BASE + r"\Revolut_650_vyrezanoe.pdf",
    "Revolut EUR \u2014 \u043f\u043e\u043f\u043e\u043b\u043d\u0435\u043d\u0438\u044f \u043d\u0430 650,00 \u20ac (\u0432\u044b\u0440\u0435\u0437\u0430\u043d\u043e \u0438\u0437 \u0432\u044b\u043f\u0438\u0441\u043a\u0438)",
    "RUSLAN TULIEI \u00b7 IBAN LT823250065686373524 \u00b7 EUR-Kontoauszug \u043e\u0442 09.12.2026",
    [
        "\u0424\u0440\u0430\u0433\u043c\u0435\u043d\u0442\u044b \u043d\u0430 \u0441\u0442\u0440\u0430\u043d\u0438\u0446\u0430\u0445 \u2014 \u043e\u0440\u0438\u0433\u0438\u043d\u0430\u043b\u044c\u043d\u044b\u0435 \u0441\u0442\u0440\u043e\u043a\u0438 \u043e\u043f\u0435\u0440\u0430\u0446\u0438\u0439, \u0432\u044b\u0440\u0435\u0437\u0430\u043d\u043d\u044b\u0435 \u0438\u0437 \u043e\u0440\u0438\u0433\u0438\u043d\u0430\u043b\u044c\u043d\u043e\u0439 \u0432\u044b\u043f\u0438\u0441\u043a\u0438 Revolut Bank UAB.",
        "\u0412 \u0432\u044b\u043f\u0438\u0441\u043a\u0435 \u043e\u043f\u0435\u0440\u0430\u0446\u0438\u0439 \u0440\u043e\u0432\u043d\u043e 650,00 \u20ac \u043d\u0435\u0442 \u2014 \u0437\u0434\u0435\u0441\u044c \u043f\u043e\u0434\u0431\u043e\u0440\u043a\u0430 \u0438\u0437 \u0438\u043c\u0435\u044e\u0449\u0438\u0445\u0441\u044f \u043f\u043e\u043f\u043e\u043b\u043d\u0435\u043d\u0438\u0439 \u043d\u0430 \u0440\u043e\u0432\u043d\u0443\u044e \u0441\u0443\u043c\u043c\u0443 650,00 \u20ac.",
        "Source PDF: Revolut.pdf (11 pages). Page numbers in the table refer to the original statement.",
    ],
)

outall = cut_pdf(
    oba_blocks,
    BASE + r"\Revolut_vse_polneniya_vyrezanoe.pdf",
    "Revolut EUR \u2014 \u0432\u0441\u0435 \u043f\u043e\u043f\u043e\u043b\u043d\u0435\u043d\u0438\u044f (48 \u043e\u043f\u0435\u0440\u0430\u0446\u0438\u0439, 3 401,34 \u20ac)",
    "RUSLAN TULIEI \u00b7 IBAN LT823250065686373524 \u00b7 EUR-Kontoauszug \u043e\u0442 09.12.2026",
    [
        "\u041a\u0430\u0436\u0434\u0430\u044f \u0441\u0442\u0440\u0430\u043d\u0438\u0446\u0430 \u2014 \u0432\u044b\u0440\u0435\u0437\u0430\u043d\u043d\u044b\u0439 \u0444\u0440\u0430\u0433\u043c\u0435\u043d\u0442 \u043e\u0440\u0438\u0433\u0438\u043d\u0430\u043b\u044c\u043d\u043e\u0439 \u0432\u044b\u043f\u0438\u0441\u043a\u0438 Revolut Bank UAB.",
        "Source PDF: Revolut.pdf (11 pages).",
    ],
)
print("saved:", out650)
print("saved:", outall)

json.dump(
    {"chosen": [dict({k: str(v) for k, v in oba_blocks[i].items()},
                      date_iso=oba_blocks[i]["date"][6:10] + "-" + oba_blocks[i]["date"][3:5] + "-" + oba_blocks[i]["date"][:2],
                      amount_num=float(oba_blocks[i]["amount"]),
                      balance_num=float(oba_blocks[i]["balance"]))
               for i in chosen],
     "all": [dict({k: str(v) for k, v in b.items()},
                  date_iso=b["date"][6:10] + "-" + b["date"][3:5] + "-" + b["date"][:2],
                  amount_num=float(b["amount"]), balance_num=float(b["balance"]))
             for b in oba_blocks]},
    open(BASE + r"\_chosen650.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("saved json")
