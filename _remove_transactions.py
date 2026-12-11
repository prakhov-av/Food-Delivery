"""Remove specific transaction blocks from the Revolut PDF by editing the page content streams."""
import json
import re
from decimal import Decimal

from pypdf import PdfReader, PdfWriter
from pypdf.generic import ContentStream, DecodedStreamObject, NameObject

BASE = r"C:\Users\offANTI\WebstormProjects\Food-Delivery"
PDF = r"C:\Users\offANTI\.minimax\v2\assets\2026\12\10\11-58-14-667-asset_20261210-115814-667_accb5650f702_5007382e-Revolut.pdf"
OUT = BASE + r"\Revolut_bez_vyrezannych_operacij.pdf"

TARGETS = [("21.09.2026", "Grx", "274,97"), ("01.10.2026", "Grx", "111,18"),
           ("12.10.2026", "Skin", "278,75")]

reader = PdfReader(PDF)

# ---------- collect text positions per page ----------
def page_lines(page):
    chunks = []

    def visitor(text, cm, tm, font_dict, font_size):
        if text and text.strip():
            chunks.append((round(tm[5], 1), round(tm[4], 1), text))

    page.extract_text(visitor_text=visitor)
    return chunks


lines_by_page = {i + 1: page_lines(p) for i, p in enumerate(reader.pages)}

# ---------- find the y-coordinates of every line belonging to the target rows ----------
DATE_RE = re.compile(r"^\d{2}\.\d{2}\.\d{4}")
remove_ys = {}   # page -> set of y values
targets_found = []

for pno, chunks in lines_by_page.items():
    # group by y
    rows = {}
    for y, x, t in chunks:
        rows.setdefault(y, []).append((x, t))
    ordered = []
    for y in sorted(rows, reverse=True):
        items = sorted(rows[y])
        ordered.append((y, "".join(t for _, t in items).strip()))
    for idx, (y, text) in enumerate(ordered):
        for date, who, amount in TARGETS:
            if text.startswith(date) and text.split(" ", 1)[1].startswith(who) and f"{amount}€" in text:
                ys = {y}
                j = idx + 1
                while j < len(ordered) and ordered[j][1].startswith(("Referenz:", "Von:", "An:", "Karte:", "Gebühr:")):
                    ys.add(ordered[j][0])
                    j += 1
                remove_ys.setdefault(pno, set()).update(ys)
                targets_found.append((pno, y, sorted(ys), text))

print("Найденные строки для удаления:")
for pno, y, ys, text in targets_found:
    print(f"  стр. {pno}: {text}")
    print(f"      строк в блоке: {len(ys)}  (y={ys})")

assert len(targets_found) == 3, targets_found


# ---------- filter content streams ----------
def translate(m, tx, ty):
    return [m[0], m[1], m[2], m[3],
            m[4] + tx * m[0] + ty * m[2],
            m[5] + tx * m[1] + ty * m[3]]


def filter_content(page, ys, eps=1.2):
    cs = ContentStream(page.get_contents(), reader)
    ops = cs.operations
    out = []
    tm = [1, 0, 0, 1, 0, 0]
    tlm = [1, 0, 0, 1, 0, 0]
    leading = 0.0
    removed = 0
    for operands, operator in ops:
        op = operator.decode("latin-1") if isinstance(operator, bytes) else str(operator)
        if op == "BT":
            tm = [1, 0, 0, 1, 0, 0]
            tlm = tm[:]
        elif op == "Tm":
            tm = [float(x) for x in operands]
            tlm = tm[:]
        elif op in ("Td", "TD"):
            tx, ty = float(operands[0]), float(operands[1])
            tlm = translate(tlm, tx, ty)
            tm = tlm[:]
            if op == "TD":
                leading = -ty
        elif op == "TL":
            leading = float(operands[0])
        elif op == "T*":
            tlm = translate(tlm, 0, -leading)
            tm = tlm[:]
        elif op in ("Tj", "TJ", "'", '"'):
            y = tm[5]
            if any(abs(y - ry) <= eps for ry in ys):
                removed += 1
                continue
        out.append([operands, operator])
    cs.operations = out
    data = cs.get_data()
    stream = DecodedStreamObject()
    stream.set_data(data)
    page.replace_contents(stream)
    return removed


writer = PdfWriter()
total_removed = 0
for i, page in enumerate(reader.pages):
    pno = i + 1
    new_page = writer.add_page(page)
    if pno in remove_ys:
        n = filter_content(new_page, remove_ys[pno])
        total_removed += n
        print(f"стр. {pno}: удалено текстовых блоков — {n}")

with open(OUT, "wb") as f:
    writer.write(f)
print("\nзаписано:", OUT, "| удалено блоков:", total_removed)

# ---------- verify ----------
check = PdfReader(OUT)
print("страниц:", len(check.pages), "(оригинал:", len(reader.pages), ")")
txt_new = "\n".join(p.extract_text() or "" for p in check.pages)
txt_old = "\n".join(p.extract_text() or "" for p in reader.pages)

for date, who, amount in TARGETS:
    needle = f"{amount}€"
    print(f"\nстроки '{who}' {amount} остались в тексте? ->", needle in txt_new and who in txt_new)

missing = []
for line in txt_old.splitlines():
    s = line.strip()
    if not s:
        continue
    if any(t[1] in s and t[2] in s for t in TARGETS):
        continue
    if s not in txt_new:
        missing.append(s)
print("\nстрок, потерянных помимо целевых:", len(missing))
for m in missing[:10]:
    print("   -", m)
