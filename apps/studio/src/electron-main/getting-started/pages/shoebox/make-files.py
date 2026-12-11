# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==11.3.0", "reportlab==4.4.3", "matplotlib==3.10.5", "pypdfium2==4.30.0"]
# ///
"""
Makes the shoebox: a month of invented receipts, bills, a booking screenshot
and a card export, as a person's phone and scanner would leave them, into
`files/`; a small preview of each PDF and the CSV into `kit/previews/`; and
`answer-key.json`, every purchase as it should be read, for checking a run.

Every store, person, address and number is made up. Run again after an edit:

    uv run apps/studio/src/electron-main/getting-started/pages/shoebox/make-files.py

The same inputs make the same files (seeded noise, fixed PDF dates).
"""

import csv
import io
import json
import math
import os
import random
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import matplotlib
import pypdfium2
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps
from reportlab.lib.colors import Color, HexColor
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as pdf_canvas

HERE = Path(__file__).resolve().parent
FILES = HERE / "files"
PREVIEWS = HERE / "kit" / "previews"
FONT_DIR = Path(matplotlib.get_data_path()) / "fonts" / "ttf"
CARD = "4417"

purchases: list[dict] = []


def money(value) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONT_DIR / name), size)


MONO = "DejaVuSansMono.ttf"
MONO_BOLD = "DejaVuSansMono-Bold.ttf"
SANS = "DejaVuSans.ttf"
SANS_BOLD = "DejaVuSans-Bold.ttf"
HAND = "DejaVuSans-Oblique.ttf"

for name, file in [
    ("Sans", SANS),
    ("Sans-Bold", SANS_BOLD),
    ("Mono", MONO),
    ("Mono-Bold", MONO_BOLD),
]:
    pdfmetrics.registerFont(TTFont(name, str(FONT_DIR / file)))


def record(file, date, merchant, category, amount, detail):
    purchases.append(
        {
            "file": file,
            "date": date,
            "merchant": merchant,
            "category": category,
            "amount": float(money(amount)),
            "detail": detail,
        }
    )


# ---------- receipts on paper ----------


def priced(items, tax_rate=None, taxed=None):
    """Subtotal, tax and total of `items` ([(name, price)]), taxing those `taxed` names (all when None)."""
    subtotal = sum(money(price) for _, price in items)
    tax = Decimal("0")
    if tax_rate is not None:
        base = sum(
            money(price) for name, price in items if taxed is None or name in taxed
        )
        tax = money(base * Decimal(str(tax_rate)))
    return subtotal, tax, subtotal + tax


def render_receipt(lines, chars=32, size=30, paper="#f6f3ec", seed=0, fade=0.0):
    """Draws a thermal receipt: monospace lines on narrow paper."""
    rng = random.Random(seed)
    regular = font(MONO, size)
    bold = font(MONO_BOLD, size)
    big = font(MONO_BOLD, int(size * 1.45))
    hand = font(HAND, int(size * 1.35))
    char_w = regular.getlength("M")
    line_h = int(size * 1.32)
    margin = int(char_w * 2)
    width = int(char_w * chars + margin * 2)
    height = margin * 2 + sum(
        int(line_h * (1.6 if line[0] == "title" else 2.6 if line[0] == "barcode" else 1))
        for line in lines
    )
    img = Image.new("RGB", (width, height), paper)
    draw = ImageDraw.Draw(img)
    y = margin
    ink = (38, 36, 40)

    def text(x, t, f, color=ink):
        draw.text((x, y), t, font=f, fill=color)

    for line in lines:
        kind = line[0]
        if kind == "title":
            w = big.getlength(line[1])
            text((width - w) / 2, line[1], big)
            y += int(line_h * 1.6)
            continue
        if kind == "barcode":
            x = margin + char_w * 3
            while x < width - margin - char_w * 3:
                bar = rng.choice([2, 2, 3, 5])
                draw.rectangle([x, y + 6, x + bar, y + line_h * 2.2], fill=ink)
                x += bar + rng.choice([2, 3, 4])
            y += int(line_h * 2.6)
            continue
        if kind in ("c", "cb"):
            f = bold if kind == "cb" else regular
            w = f.getlength(line[1])
            text((width - w) / 2, line[1], f)
        elif kind in ("lr", "lrb"):
            f = bold if kind == "lrb" else regular
            text(margin, line[1], f)
            text(width - margin - f.getlength(line[2]), line[2], f)
        elif kind == "l":
            text(margin, line[1], regular)
        elif kind == "rule":
            text(margin, "-" * chars, regular, (90, 88, 92))
        elif kind == "hand":
            # A pen's line over the paper, written after the print.
            layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
            ImageDraw.Draw(layer).text(
                (margin + char_w * line[2], y - size * 0.25),
                line[1],
                font=hand,
                fill=(28, 52, 150, 235),
            )
            layer = layer.rotate(line[3], center=(width / 2, y), resample=Image.BICUBIC)
            img.paste(layer, (0, 0), layer)
        y += line_h
    # Thermal print fades unevenly.
    if fade > 0:
        wash = Image.new("L", img.size, 0)
        wd = ImageDraw.Draw(wash)
        for _ in range(6):
            cx, cy = rng.uniform(0, width), rng.uniform(0, height)
            r = rng.uniform(width * 0.3, width * 0.8)
            wd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=int(255 * fade))
        wash = wash.filter(ImageFilter.GaussianBlur(width / 6))
        img = Image.composite(Image.new("RGB", img.size, paper), img, wash)
    return img


def texture(size, kind, seed):
    rng = random.Random(seed)
    w, h = size
    if kind == "wood":
        base = Image.new("RGB", size, (150, 106, 70))
        px = base.load()
        phase = [rng.uniform(0, 6.28) for _ in range(4)]
        for x in range(w):
            for yy in range(0, h, 2):
                v = (
                    math.sin(x * 0.045 + math.sin(yy * 0.004 + phase[0]) * 3)
                    + 0.5 * math.sin(x * 0.17 + phase[1] + yy * 0.001)
                    + 0.3 * math.sin(x * 0.011 + phase[2])
                )
                r, g, b = 150 + v * 16, 104 + v * 12, 68 + v * 8
                px[x, yy] = (int(r), int(g), int(b))
                if yy + 1 < h:
                    px[x, yy + 1] = (int(r), int(g), int(b))
        return base
    if kind == "counter":
        base = Image.new("RGB", size, (214, 214, 210))
        noise = Image.effect_noise(size, 22).convert("RGB")
        return ImageChops.multiply(base, ImageOps.autocontrast(noise, cutoff=2).point(lambda v: 200 + v // 5))
    if kind == "dark":
        base = Image.new("RGB", size, (44, 46, 52))
        noise = Image.effect_noise(size, 14).convert("RGB")
        return ImageChops.add(base, noise.point(lambda v: v // 12))
    if kind == "linen":
        base = Image.new("RGB", size, (226, 220, 206))
        d = ImageDraw.Draw(base)
        for x in range(0, w, 3):
            d.line([(x, 0), (x, h)], fill=(218 + rng.randint(-4, 4), 211, 197))
        for yy in range(0, h, 3):
            d.line([(0, yy), (w, yy)], fill=(220, 213 + rng.randint(-4, 4), 199))
        return base
    raise ValueError(kind)


def phone_photo(paper_img, out, *, seed, bg, angle, size=(1080, 1440), fill=0.86, shift=(0, 0)):
    """Lays the paper on a surface, slightly turned, and shoots it as a phone would."""
    rng = random.Random(seed)
    canvas = texture(size, bg, seed)
    scale = min(size[0] * 0.8 / paper_img.width, size[1] * fill / paper_img.height)
    paper = paper_img.resize(
        (int(paper_img.width * scale), int(paper_img.height * scale)), Image.LANCZOS
    )
    # A gentle crease: light from one side across the paper.
    shade = Image.linear_gradient("L").rotate(90).resize(paper.size)
    shade = shade.point(lambda v: 232 + v * 23 // 255)
    paper = ImageChops.multiply(paper, Image.merge("RGB", [shade] * 3))
    crease_y = int(paper.height * rng.uniform(0.35, 0.6))
    cd = ImageDraw.Draw(paper)
    cd.line([(0, crease_y), (paper.width, crease_y + rng.randint(-8, 8))], fill=(222, 219, 212), width=2)
    mask = Image.new("L", paper.size, 255)
    rotated = paper.rotate(angle, expand=True, resample=Image.BICUBIC, fillcolor=(0, 0, 0))
    rmask = mask.rotate(angle, expand=True, resample=Image.BICUBIC)
    x = (size[0] - rotated.width) // 2 + shift[0]
    y = (size[1] - rotated.height) // 2 + shift[1]
    shadow = Image.new("L", size, 0)
    shadow.paste(rmask, (x + 14, y + 18))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18)).point(lambda v: v * 0.55)
    canvas = Image.composite(Image.new("RGB", size, (10, 8, 6)), canvas, shadow)
    canvas.paste(rotated, (x, y), rmask)
    # Uneven light and a phone's softness.
    light = Image.radial_gradient("L").resize(size).point(lambda v: 255 - v * 70 // 255)
    lx, ly = rng.randint(-200, 200), rng.randint(-250, 100)
    light = ImageChops.offset(light, lx, ly)
    canvas = ImageChops.multiply(canvas, Image.merge("RGB", [light] * 3))
    canvas = canvas.filter(ImageFilter.GaussianBlur(0.7))
    canvas = ImageChops.add(canvas, Image.effect_noise(size, 10).convert("RGB").point(lambda v: v // 40))
    canvas.save(out, "JPEG", quality=78, optimize=True)


def store_receipt(header, items, *, tax_rate, taxed=None, when, extra_footer=(), pay="VISA"):
    subtotal, tax, total = priced(items, tax_rate, taxed)
    lines = [("title", header[0])] + [("c", h) for h in header[1:]] + [("blank",), ("rule",)]
    for name, price in items:
        lines.append(("lr", name, f"{money(price):.2f}"))
    lines += [
        ("rule",),
        ("lr", "SUBTOTAL", f"{subtotal:.2f}"),
        ("lr", "TAX", f"{tax:.2f}"),
        ("lrb", "TOTAL", f"{total:.2f}"),
        ("blank",),
        ("lr", f"{pay} ****{CARD}", f"{total:.2f}"),
        ("l", f"{when}"),
        ("blank",),
        *extra_footer,
    ]
    return lines, total


def make_photos():
    # 1. Groceries, early in the month.
    items = [
        ("BANANAS 2.1LB", 1.32),
        ("OAT MILK 64OZ", 4.49),
        ("SOURDOUGH LOAF", 5.99),
        ("EGGS LG DOZEN", 4.79),
        ("BABY SPINACH", 3.49),
        ("CHICKEN THIGHS 2.6LB", 11.82),
        ("OLIVE OIL 1L", 12.99),
        ("COFFEE BEANS 12OZ", 13.99),
        ("TOMATOES ON VINE", 3.84),
        ("DISH SOAP", 3.29),
    ]
    lines, total = store_receipt(
        ["GREENLEAF MARKET", "1180 Orchard Ave", "Store #12  (555) 014-2290"],
        items,
        tax_rate=0.0725,
        taxed={"DISH SOAP"},
        when="11/02/2026  10:14 AM  LANE 4",
        extra_footer=[("c", "YOU SAVED $3.10 TODAY"), ("c", "THANK YOU FOR SHOPPING"), ("barcode",)],
    )
    phone_photo(render_receipt(lines, seed=1, fade=0.18), FILES / "IMG_4471.jpg", seed=1, bg="wood", angle=-4.5)
    record("IMG_4471.jpg", "2026-11-02", "Greenleaf Market", "Groceries", total, "Weekly groceries")

    # 2. Coffee.
    items = [("OAT LATTE 12OZ", 5.75), ("ALMOND CROISSANT", 4.50)]
    lines, total = store_receipt(
        ["EMBER & OAK", "COFFEE", "22 Mill Street"],
        items,
        tax_rate=0.0725,
        when="11/05/2026  8:02 AM",
        extra_footer=[("c", "Order #318 - for HERE"), ("c", "see you tomorrow?")],
    )
    phone_photo(
        render_receipt(lines, chars=28, seed=2), FILES / "IMG_4489.jpg", seed=2, bg="dark", angle=7, fill=0.62
    )
    record("IMG_4489.jpg", "2026-11-05", "Ember & Oak Coffee", "Eating out", total, "Latte and a croissant")

    # 3. Hardware.
    items = [
        ("FURNACE FILTER 20X25 2PK", 24.98),
        ("LED BULB A19 4PK", 12.49),
        ("PICTURE HOOKS 20CT", 4.99),
        ("WD LUBRICANT 8OZ", 5.29),
    ]
    lines, total = store_receipt(
        ["HARBOR HARDWARE", "& Garden Supply", "300 Quay Rd  Bayside"],
        items,
        tax_rate=0.0725,
        when="11/08/2026  2:47 PM  REG 2",
        extra_footer=[("c", "RETURNS WITHIN 30 DAYS"), ("c", "WITH RECEIPT"), ("barcode",)],
    )
    phone_photo(render_receipt(lines, chars=34, seed=3), FILES / "IMG_4502.jpg", seed=3, bg="counter", angle=3)
    record("IMG_4502.jpg", "2026-11-08", "Harbor Hardware", "Home", total, "Furnace filters, bulbs, hooks")

    # 4. Dinner, the tip written in by hand.
    items = [
        ("BURRATA", 14.00),
        ("CACIO E PEPE", 21.00),
        ("BRANZINO", 29.00),
        ("HOUSE RED GL x2", 24.00),
        ("TIRAMISU", 9.00),
    ]
    subtotal, tax, before_tip = priced(items, 0.0875)
    tip = Decimal("20.00")
    total = before_tip + tip
    lines = (
        [("title", "TRATTORIA SOLE"), ("c", "41 Vine Street"), ("blank",), ("l", "TABLE 9    GUESTS 2    SERVER: MIA"), ("rule",)]
        + [("lr", n, f"{money(p):.2f}") for n, p in items]
        + [
            ("rule",),
            ("lr", "SUBTOTAL", f"{subtotal:.2f}"),
            ("lr", "TAX", f"{tax:.2f}"),
            ("lrb", "AMOUNT", f"{before_tip:.2f}"),
            ("blank",),
            ("lr", "TIP", "______"),
            ("hand", f"{tip:.2f}", 22, 2),
            ("blank",),
            ("lr", "TOTAL", "______"),
            ("hand", f"{total:.2f}", 21, 3),
            ("blank",),
            ("l", f"VISA ****{CARD}  11/14/2026 8:51PM"),
            ("blank",),
            ("c", "grazie!"),
        ]
    )
    phone_photo(render_receipt(lines, chars=34, seed=4), FILES / "IMG_4517.jpg", seed=4, bg="linen", angle=-2)
    record("IMG_4517.jpg", "2026-11-14", "Trattoria Sole", "Eating out", total, "Dinner for two, with a $20 tip")

    # 5. Groceries again.
    items = [
        ("APPLES HONEYCRISP", 6.12),
        ("GREEK YOGURT 32OZ", 6.49),
        ("PASTA RIGATONI", 2.79),
        ("PASTA RIGATONI", 2.79),
        ("PARMESAN WEDGE", 9.99),
        ("SALMON FILLET 1.1LB", 15.39),
        ("BROCCOLI CROWNS", 2.98),
        ("SPARKLING WATER 12PK", 6.99),
        ("PAPER TOWELS 6RL", 11.49),
        ("CHOCOLATE BAR 70%", 3.99),
        ("TORTILLA CHIPS", 4.29),
    ]
    lines, total = store_receipt(
        ["GREENLEAF MARKET", "1180 Orchard Ave", "Store #12  (555) 014-2290"],
        items,
        tax_rate=0.0725,
        taxed={"SPARKLING WATER 12PK", "PAPER TOWELS 6RL"},
        when="11/16/2026  5:38 PM  LANE 2",
        extra_footer=[("c", "THANK YOU FOR SHOPPING"), ("barcode",)],
    )
    phone_photo(render_receipt(lines, seed=5, fade=0.3), FILES / "IMG_4533.jpg", seed=5, bg="wood", angle=5.5)
    record("IMG_4533.jpg", "2026-11-16", "Greenleaf Market", "Groceries", total, "Groceries")

    # 6. Pharmacy, from a flatbed scanner: straight, white, a little gray.
    items = [("ALLERGY RELIEF 30CT", 14.99), ("SUNSCREEN SPF50", 9.49)]
    lines, total = store_receipt(
        ["CORNER PHARMACY", "88 Elm & 3rd"],
        items,
        tax_rate=0.0725,
        when="11/19/2026  6:12 PM",
        extra_footer=[("c", "Rx savings club: 0 pts"), ("c", "Feel better soon")],
    )
    paper = render_receipt(lines, chars=30, seed=6, paper="#fbfbf9")
    page = Image.new("RGB", (900, 1240), (246, 246, 244))
    paper.thumbnail((620, 1180))
    page.paste(paper.rotate(-0.6, expand=True, fillcolor=(246, 246, 244)), (120, 40))
    page = ImageOps.grayscale(page).convert("RGB")
    page.save(FILES / "receipt.png", optimize=True)
    record("receipt.png", "2026-11-19", "Corner Pharmacy", "Health", total, "Allergy pills and sunscreen")

    # 7. A parking stub, small and crumpled.
    lines = [
        ("title", "CENTRAL GARAGE"),
        ("c", "Level P2  -  Space 214"),
        ("rule",),
        ("lr", "IN ", "11/21/2026 10:02"),
        ("lr", "OUT", "11/21/2026 13:14"),
        ("lr", "TIME", "3h 12m"),
        ("rule",),
        ("lrb", "PAID", "18.00"),
        ("l", f"VISA ****{CARD}"),
        ("blank",),
        ("c", "KEEP THIS TICKET"),
    ]
    phone_photo(
        render_receipt(lines, chars=26, seed=7, paper="#efe9da"),
        FILES / "Untitled.jpg",
        seed=7,
        bg="dark",
        angle=-11,
        fill=0.5,
        size=(1080, 1080),
    )
    record("Untitled.jpg", "2026-11-21", "Central Garage", "Transport", 18, "Parking, 3 hours")


# ---------- PDFs ----------


def pdf_bytes(draw, *, ocr=None):
    buf = io.BytesIO()
    c = pdf_canvas.Canvas(buf, pagesize=letter, invariant=1)
    c.setTitle("")
    c.setAuthor("")
    c.setCreator("")
    c.setProducer("")
    draw(c)
    c.showPage()
    c.save()
    return buf.getvalue()


def ink(c, hex_color):
    c.setFillColor(HexColor(hex_color))
    c.setStrokeColor(HexColor(hex_color))


def power_bill(c):
    w, h = letter
    ink(c, "#1f4e79")
    c.rect(0, h - 92, w, 92, stroke=0, fill=1)
    ink(c, "#ffd24a")
    p = c.beginPath()
    p.moveTo(58, h - 22)
    p.lineTo(44, h - 50)
    p.lineTo(56, h - 50)
    p.lineTo(48, h - 74)
    p.lineTo(70, h - 42)
    p.lineTo(58, h - 42)
    p.close()
    c.drawPath(p, stroke=0, fill=1)
    ink(c, "#ffffff")
    c.setFont("Sans-Bold", 20)
    c.drawString(84, h - 50, "Northvale Power & Light")
    c.setFont("Sans", 9.5)
    c.drawString(84, h - 66, "Customer care (555) 010-7700  ·  northvale-power.example")
    ink(c, "#1c1917")
    c.setFont("Sans-Bold", 13)
    c.drawString(44, h - 128, "Your electric bill")
    c.setFont("Sans", 10)
    rows = [
        ("Account number", "3381-20947-6"),
        ("Service address", "214 Alder Lane, Apt 3"),
        ("Billing period", "Oct 15 - Nov 14, 2026 (31 days)"),
        ("Bill date", "Nov 17, 2026"),
    ]
    y = h - 150
    for k, v in rows:
        c.setFillColor(HexColor("#57534e"))
        c.drawString(44, y, k)
        c.setFillColor(HexColor("#1c1917"))
        c.drawString(160, y, v)
        y -= 16
    # Amount due box.
    ink(c, "#eef4fa")
    c.roundRect(370, h - 214, 200, 96, 8, stroke=0, fill=1)
    ink(c, "#1f4e79")
    c.setFont("Sans", 10)
    c.drawString(386, h - 138, "Amount due")
    c.setFont("Sans-Bold", 28)
    c.drawString(386, h - 172, "$116.42")
    c.setFont("Sans", 9.5)
    c.drawString(386, h - 196, "Due Dec 7, 2026 · Autopay on")
    # Charges.
    y = h - 250
    c.setFont("Sans-Bold", 11)
    ink(c, "#1c1917")
    c.drawString(44, y, "Charges this period")
    y -= 8
    c.setStrokeColor(HexColor("#d7d3d0"))
    c.line(44, y, 570, y)
    c.setFont("Sans", 10)
    charges = [
        ("Customer charge", "12.50"),
        ("Delivery, 612 kWh x $0.0631", "38.62"),
        ("Energy, 612 kWh x $0.0897", "54.90"),
        ("State and city taxes", "10.40"),
    ]
    for name, amt in charges:
        y -= 18
        c.drawString(44, y, name)
        c.drawRightString(570, y, amt)
    y -= 10
    c.line(44, y, 570, y)
    y -= 18
    c.setFont("Sans-Bold", 10.5)
    c.drawString(44, y, "Total current charges")
    c.drawRightString(570, y, "116.42")
    y -= 26
    c.setFont("Sans", 10)
    c.setFillColor(HexColor("#57534e"))
    c.drawString(44, y, "Previous bill $84.20  ·  Payment received Oct 28, thank you  ·  Balance forward $0.00")
    # Usage chart.
    y -= 46
    ink(c, "#1c1917")
    c.setFont("Sans-Bold", 11)
    c.drawString(44, y, "Your usage, kWh")
    months = ["Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"]
    kwh = [520, 560, 515, 470, 405, 380, 430, 488, 470, 402, 441, 612]
    base = y - 150
    for i, (m, v) in enumerate(zip(months, kwh)):
        x = 50 + i * 42
        bh = v / 650 * 120
        ink(c, "#1f4e79" if i == 11 else "#a9bfd6")
        c.rect(x, base, 26, bh, stroke=0, fill=1)
        ink(c, "#57534e")
        c.setFont("Sans", 8.5)
        c.drawCentredString(x + 13, base - 12, m)
        if i in (10, 11):
            c.drawCentredString(x + 13, base + bh + 4, str(v))
    c.setFont("Sans", 9.5)
    ink(c, "#1c1917")
    c.drawString(44, base - 36, "You used 39% more than last month. Daily average: 19.7 kWh (last month 14.2).")
    c.drawString(44, base - 50, "Average temperature this period: 41°F (last period 55°F).")
    # Tear-off stub.
    c.setDash(3, 3)
    c.setStrokeColor(HexColor("#a9a29d"))
    c.line(30, 150, w - 30, 150)
    c.setDash()
    c.setFont("Sans", 9)
    c.drawString(44, 128, "Return this part with a check if you do not use autopay.")
    c.setFont("Mono", 10)
    c.drawString(44, 108, "3381209476  000011642  20261207")
    c.setFont("Sans-Bold", 11)
    c.drawString(370, 108, "Amount due  $116.42")


def scanned_pdf(draw, out, ocr_lines, seed):
    """Renders a clean PDF to pixels, then scans it: gray, skewed, speckled, with the text layer a scanner's OCR adds."""
    clean = pdf_bytes(draw)
    pdf = pypdfium2.PdfDocument(clean)
    page = pdf[0].render(scale=1.6).to_pil().convert("L")
    rng = random.Random(seed)
    page = page.rotate(0.8, resample=Image.BICUBIC, fillcolor=250, expand=False)
    page = page.point(lambda v: int(min(255, v * 0.93 + 14)))
    speck = Image.effect_noise(page.size, 30).point(lambda v: 0 if v < 18 else 255)
    page = ImageChops.darker(page, speck)
    page = page.filter(ImageFilter.GaussianBlur(0.5))
    buf = io.BytesIO()
    page.save(buf, "JPEG", quality=60)
    w, h = letter

    def draw_scan(c):
        c.drawImage(ImageReader(io.BytesIO(buf.getvalue())), 0, 0, w, h)
        t = c.beginText()
        t.setTextRenderMode(3)
        t.setFont("Sans", 10)
        t.setTextOrigin(44, h - 60)
        for line in ocr_lines:
            t.textLine(line)
        c.drawText(t)

    out.write_bytes(pdf_bytes(draw_scan))
    _ = rng


def internet_invoice(c):
    w, h = letter
    ink(c, "#5b3fd1")
    c.circle(62, h - 60, 16, stroke=0, fill=1)
    ink(c, "#ffffff")
    c.setFont("Sans-Bold", 14)
    c.drawCentredString(62, h - 65, "L")
    ink(c, "#1c1917")
    c.setFont("Sans-Bold", 18)
    c.drawString(88, h - 66, "Lumen Fiber")
    c.setFont("Sans", 9)
    c.setFillColor(HexColor("#79716b"))
    c.drawRightString(570, h - 54, "INVOICE 88213")
    c.drawRightString(570, h - 68, "Issued Nov 1, 2026")
    ink(c, "#1c1917")
    c.setFont("Sans", 10)
    c.drawString(44, h - 120, "Billed to: Account LF-0042719, 214 Alder Lane, Apt 3")
    c.drawString(44, h - 136, "Service: Fiber 500 home internet")
    y = h - 180
    c.setFont("Sans-Bold", 10)
    c.drawString(44, y, "Description")
    c.drawString(330, y, "Period")
    c.drawRightString(570, y, "Amount")
    c.setStrokeColor(HexColor("#d7d3d0"))
    c.line(44, y - 6, 570, y - 6)
    c.setFont("Sans", 10)
    for desc, period, amt in [
        ("Fiber 500 plan", "Nov 1 - Nov 30", "60.00"),
        ("Wi-Fi router rental", "Nov 1 - Nov 30", "5.00"),
        ("Promotional credit (ended Oct 31)", "", "0.00"),
    ]:
        y -= 20
        c.drawString(44, y, desc)
        c.drawString(330, y, period)
        c.drawRightString(570, y, amt)
    y -= 12
    c.line(44, y, 570, y)
    y -= 22
    c.setFont("Sans-Bold", 12)
    c.drawString(330, y, "Total")
    c.drawRightString(570, y, "$65.00")
    y -= 40
    c.setFont("Sans", 9.5)
    c.setFillColor(HexColor("#57534e"))
    c.drawString(44, y, f"Paid by autopay on Nov 9, 2026 with card ending {CARD}.")
    c.drawString(44, y - 14, "Your $20/month promotional credit ended Oct 31, 2026. Your plan is now $60/month.")
    c.drawString(44, y - 28, "Own your router and save $5/month: see lumen-fiber.example/router.")


def gym_receipt(c):
    w, h = letter
    ink(c, "#111111")
    c.rect(44, h - 96, 40, 40, stroke=0, fill=1)
    ink(c, "#ffffff")
    c.setFont("Sans-Bold", 20)
    c.drawCentredString(64, h - 84, "I")
    ink(c, "#111111")
    c.setFont("Sans-Bold", 16)
    c.drawString(96, h - 74, "IRONWOOD FITNESS")
    c.setFont("Sans", 9)
    c.drawString(96, h - 88, "Payment receipt")
    c.setFont("Sans", 10.5)
    rows = [
        ("Member", "Member #20-55817"),
        ("Plan", "Standard, monthly"),
        ("Date charged", "November 1, 2026"),
        ("Paid with", f"Visa ending {CARD}"),
        ("Monthly dues", "$39.00"),
        ("Annual facility fee (1/12)", "$3.00"),
        ("Total charged", "$42.00"),
    ]
    y = h - 140
    for k, v in rows:
        c.setFont("Sans", 10.5)
        c.drawString(44, y, k)
        c.setFont("Sans-Bold" if k == "Total charged" else "Sans", 10.5)
        c.drawString(250, y, v)
        y -= 20
    c.setFont("Sans", 9)
    c.setFillColor(HexColor("#79716b"))
    c.drawString(44, y - 20, "Visits this month: 3. Freeze your membership any time from the member desk.")


def dental_invoice(c):
    w, h = letter
    ink(c, "#0e7869")
    c.setFont("Sans-Bold", 17)
    c.drawString(44, h - 64, "Bright Smile Dental Studio")
    ink(c, "#57534e")
    c.setFont("Sans", 9.5)
    c.drawString(44, h - 80, "905 Harbor Blvd, Suite 2  ·  (555) 017-3344")
    ink(c, "#1c1917")
    c.setFont("Sans-Bold", 12)
    c.drawString(44, h - 120, "Patient statement")
    c.setFont("Sans", 10)
    c.drawString(44, h - 138, "Patient #7731  ·  Visit Nov 23, 2026  ·  Statement date Nov 24, 2026")
    y = h - 178
    c.setFont("Sans-Bold", 10)
    for x, t in [(44, "Code"), (100, "Service"), (360, "Fee"), (430, "Insurance"), (570, "You pay")]:
        if t == "You pay":
            c.drawRightString(x, y, t)
        else:
            c.drawString(x, y, t)
    c.setStrokeColor(HexColor("#d7d3d0"))
    c.line(44, y - 6, 570, y - 6)
    c.setFont("Sans", 10)
    for code, svc, fee, ins, you in [
        ("D1110", "Cleaning, adult", "128.00", "128.00", "0.00"),
        ("D0274", "X-rays, 4 bitewing", "74.00", "59.00", "15.00"),
        ("D2391", "Filling, one surface", "210.00", "140.00", "70.00"),
    ]:
        y -= 20
        c.drawString(44, y, code)
        c.drawString(100, y, svc)
        c.drawRightString(400, y, fee)
        c.drawRightString(480, y, ins)
        c.drawRightString(570, y, you)
    y -= 12
    c.line(44, y, 570, y)
    y -= 22
    c.setFont("Sans-Bold", 12)
    c.drawString(360, y, "Paid today")
    c.drawRightString(570, y, "$85.00")
    c.setFont("Sans", 9.5)
    c.setFillColor(HexColor("#57534e"))
    c.drawString(44, y - 36, f"Paid at the front desk with Visa ending {CARD}. Next cleaning due May 2027.")


def make_pdfs():
    ocr = [
        "Northvale Power & Light  Your electric bill",
        "Account number 3381-20947-6  Billing period Oct 15 - Nov 14, 2026  Bill date Nov 17, 2026",
        "Amount due $116.42  Due Dec 7, 2026  Autopay on",
        "Customer charge 12.50  Delivery 612 kWh 38.62  Energy 612 kWh 54.90  Taxes 10.40  Total current charges 116.42",
        "Previous bill $84.20  You used 39% more than last month",
    ]
    scanned_pdf(power_bill, FILES / "scan0001.pdf", ocr, seed=8)
    record("scan0001.pdf", "2026-11-17", "Northvale Power & Light", "Bills", 116.42, "Electricity, Oct 15 to Nov 14 (612 kWh)")
    (FILES / "invoice_88213.pdf").write_bytes(pdf_bytes(internet_invoice))
    record("invoice_88213.pdf", "2026-11-09", "Lumen Fiber", "Bills", 65, "Home internet for November")
    (FILES / "download (3).pdf").write_bytes(pdf_bytes(gym_receipt))
    record("download (3).pdf", "2026-11-01", "Ironwood Fitness", "Health", 42, "Gym membership, monthly")
    (FILES / "doc20261123.pdf").write_bytes(pdf_bytes(dental_invoice))
    record("doc20261123.pdf", "2026-11-23", "Bright Smile Dental Studio", "Health", 85, "Cleaning, x-rays and a filling")


# ---------- a booking screenshot ----------


def make_screenshot():
    s = 2  # a Retina screenshot
    W, H = 760, 640
    img = Image.new("RGB", (W * s, H * s), (255, 255, 255))
    d = ImageDraw.Draw(img)
    f = lambda name, size: font(name, size * s)  # noqa: E731
    # Header.
    d.rectangle([0, 0, W * s, 56 * s], fill=(32, 58, 44))
    d.polygon([(24 * s, 40 * s), (36 * s, 14 * s), (48 * s, 40 * s)], fill=(140, 196, 120))
    d.text((58 * s, 17 * s), "Cedar Hollow Cabins", font=f(SANS_BOLD, 18), fill=(255, 255, 255))
    d.text((W * s - 150 * s, 21 * s), "My trips   Help", font=f(SANS, 12), fill=(210, 226, 214))
    # Picture of the cabin: flat hills and pines.
    top, bottom = 56 * s, 236 * s
    for i in range(bottom - top):
        t = i / (bottom - top)
        d.line([(0, top + i), (W * s, top + i)], fill=(int(196 - 60 * t), int(214 - 40 * t), int(226 - 70 * t)))
    d.polygon([(0, 190 * s), (220 * s, 120 * s), (470 * s, 180 * s), (W * s, 110 * s), (W * s, 236 * s), (0, 236 * s)], fill=(88, 120, 96))
    rng = random.Random(9)
    for i in range(26):
        x = rng.randint(0, W) * s
        base = rng.randint(200, 236) * s
        hgt = rng.randint(40, 80) * s
        d.polygon([(x - hgt // 4, base), (x, base - hgt), (x + hgt // 4, base)], fill=(38, 72, 52))
    d.rectangle([330 * s, 176 * s, 410 * s, 224 * s], fill=(120, 76, 48))
    d.polygon([(320 * s, 178 * s), (370 * s, 146 * s), (420 * s, 178 * s)], fill=(70, 46, 34))
    d.rectangle([362 * s, 196 * s, 380 * s, 224 * s], fill=(244, 206, 120))
    # Confirmation.
    d.ellipse([32 * s, 260 * s, 60 * s, 288 * s], fill=(41, 168, 69))
    d.line([(39 * s, 274 * s), (45 * s, 281 * s), (54 * s, 267 * s)], fill=(255, 255, 255), width=3 * s)
    d.text((72 * s, 258 * s), "Your stay is booked!", font=f(SANS_BOLD, 22), fill=(28, 25, 23))
    d.text((72 * s, 288 * s), "Confirmation CHC-58214  ·  Booked Nov 12, 2026", font=f(SANS, 12), fill=(121, 113, 107))
    # Details card.
    d.rounded_rectangle([32 * s, 320 * s, 380 * s, 608 * s], radius=10 * s, outline=(231, 229, 228), width=s)
    rows = [
        ("Cabin", "The Fern, sleeps 2"),
        ("Check-in", "Fri, Dec 18, 2026, 4 PM"),
        ("Check-out", "Sun, Dec 20, 2026, 11 AM"),
        ("Guests", "2 adults"),
        ("Address", "Cedar Hollow Rd, Pine Ridge"),
    ]
    y = 340
    for k, v in rows:
        d.text((52 * s, y * s), k, font=f(SANS, 12), fill=(121, 113, 107))
        d.text((150 * s, y * s), v, font=f(SANS, 12), fill=(28, 25, 23))
        y += 30
    d.text((52 * s, (y + 14) * s), "Free cancellation until Dec 11", font=f(SANS_BOLD, 12), fill=(23, 98, 41))
    # Price card.
    d.rounded_rectangle([400 * s, 320 * s, 728 * s, 608 * s], radius=10 * s, fill=(250, 250, 249), outline=(231, 229, 228), width=s)
    price = [("$148.00 x 2 nights", "296.00"), ("Cleaning fee", "45.00"), ("Lodging tax 9.83%", "33.52")]
    y = 340
    d.text((420 * s, y * s), "Price details", font=f(SANS_BOLD, 14), fill=(28, 25, 23))
    y += 34
    for k, v in price:
        d.text((420 * s, y * s), k, font=f(SANS, 12), fill=(68, 64, 60))
        tw = d.textlength(v, font=f(SANS, 12))
        d.text((708 * s - tw, y * s), v, font=f(SANS, 12), fill=(68, 64, 60))
        y += 28
    d.line([(420 * s, (y + 4) * s), (708 * s, (y + 4) * s)], fill=(215, 211, 208), width=s)
    y += 16
    d.text((420 * s, y * s), "Total charged (USD)", font=f(SANS_BOLD, 14), fill=(28, 25, 23))
    tw = d.textlength("$374.52", font=f(SANS_BOLD, 14))
    d.text((708 * s - tw, y * s), "$374.52", font=f(SANS_BOLD, 14), fill=(28, 25, 23))
    y += 30
    d.text((420 * s, y * s), f"Charged Nov 12 to Visa ••{CARD}", font=f(SANS, 12), fill=(121, 113, 107))
    img = img.quantize(colors=96, method=Image.MEDIANCUT, dither=Image.Dither.NONE)
    img.save(FILES / "Screenshot 2026-11-12 at 9.41.12 PM.png", optimize=True)
    record("Screenshot 2026-11-12 at 9.41.12 PM.png", "2026-11-12", "Cedar Hollow Cabins", "Travel", 374.52, "Two nights in a cabin, Dec 18 to 20")


# ---------- a card export ----------

CARD_ROWS = [
    # (date, description, category the bank guessed, amount, our merchant, our category, detail)
    ("11/01/2026", "STREAMFLIX.COM 866-555-0148", "Entertainment", 15.49, "Streamflix", "Subscriptions", "Video streaming"),
    ("11/02/2026", "TUNELY*PREMIUM INDIV", "Entertainment", 10.99, "Tunely Premium", "Subscriptions", "Music streaming"),
    ("11/03/2026", "ZIPRIDE *TRIP 8H2K", "Travel", 18.72, "ZipRide", "Transport", "Ride"),
    ("11/04/2026", "QUIKFUEL #2231", "Gas", 48.10, "QuikFuel", "Transport", "Gas"),
    ("11/06/2026", "PIXELBOX+ MEMBERSHIP", "Entertainment", 7.99, "Pixelbox+", "Subscriptions", "Game streaming"),
    ("11/07/2026", "DOORDROP*NOODLE HOUSE", "Restaurants", 31.86, "Noodle House (DoorDrop)", "Eating out", "Delivery"),
    ("11/09/2026", "CLOUDBOX STORAGE 50GB", "Services", 2.99, "Cloudbox", "Subscriptions", "Cloud storage"),
    ("11/10/2026", "ZIPRIDE *TRIP 3MM1", "Travel", 22.40, "ZipRide", "Transport", "Ride"),
    ("11/11/2026", "AUTOPAY PAYMENT - THANK YOU", "", -850.00, None, None, None),
    ("11/13/2026", "MARKETLY*ORDER 113-88213", "Shopping", 64.99, "Marketly", "Shopping", "Online order"),
    ("11/15/2026", "TUNELY*FAMILY PLAN", "Entertainment", 16.99, "Tunely Family", "Subscriptions", "Music streaming, family plan"),
    ("11/18/2026", "DOORDROP*TACO VERDE", "Restaurants", 27.45, "Taco Verde (DoorDrop)", "Eating out", "Delivery"),
    ("11/20/2026", "QUIKFUEL #2231", "Gas", 44.65, "QuikFuel", "Transport", "Gas"),
    ("11/22/2026", "MARKETLY*ORDER 113-90447", "Shopping", 29.99, "Marketly", "Shopping", "Online order"),
    ("11/24/2026", "BLOOM AND STEM FLORIST", "Shopping", 38.00, "Bloom & Stem", "Shopping", "Flowers"),
    ("11/27/2026", "ZIPRIDE *TRIP 9QX4", "Travel", 16.05, "ZipRide", "Transport", "Ride"),
    ("11/28/2026", "LINGOLEAF ANNUAL RENEWAL", "Education", 89.99, "LingoLeaf", "Subscriptions", "Language app, yearly renewal"),
]


def make_csv():
    out = io.StringIO()
    wr = csv.writer(out, quoting=csv.QUOTE_ALL, lineterminator="\r\n")
    wr.writerow(["TRANS_DT", "POST_DT", "DESC", "MCC_CAT", "AMT", "CR/DR", "REF #"])
    rng = random.Random(10)
    for date, desc, cat, amt, merchant, category, detail in CARD_ROWS:
        m, dd, yy = date.split("/")
        post = f"{m}/{min(int(dd) + rng.choice([1, 1, 2]), 30):02d}/{yy}"
        wr.writerow([date, post, desc, cat, f"{abs(amt):.2f}", "CR" if amt < 0 else "DR", f"{rng.randrange(10**11, 10**12)}"])
        if merchant:
            record("export_20261201.csv", f"{yy}-{m}-{dd}", merchant, category, amt, detail)
    (FILES / "export_20261201.csv").write_text(out.getvalue())


# ---------- previews of what a page cannot draw ----------


def make_previews():
    for name in ["scan0001.pdf", "invoice_88213.pdf", "download (3).pdf", "doc20261123.pdf"]:
        pdf = pypdfium2.PdfDocument(FILES / name)
        img = pdf[0].render(scale=1.2).to_pil().convert("RGB")
        img.thumbnail((400, 400))
        img.save(PREVIEWS / f"{name}.png", optimize=True)
    # The CSV as a spreadsheet would show it.
    rows = list(csv.reader((FILES / "export_20261201.csv").read_text().splitlines()))
    s = 2
    W, H = 320, 400
    img = Image.new("RGB", (W * s, H * s), (255, 255, 255))
    d = ImageDraw.Draw(img)
    f = font(SANS, 9 * s)
    fb = font(SANS_BOLD, 9 * s)
    cols = [(0, 62), (2, 210), (4, 48)]
    rh = 19
    for r, row in enumerate(rows[:22]):
        y = r * rh
        if r == 0:
            d.rectangle([0, 0, W * s, rh * s], fill=(237, 243, 238))
        x = 0
        for ci, cw in cols:
            d.text(((x + 6) * s, (y + 4) * s), row[ci][:30], font=fb if r == 0 else f, fill=(40, 40, 40))
            x += cw
            d.line([(x * s, y * s), (x * s, (y + rh) * s)], fill=(220, 220, 220), width=1)
        d.line([(0, (y + rh) * s), (W * s, (y + rh) * s)], fill=(225, 225, 225), width=1)
    img = img.resize((W, H), Image.LANCZOS)
    img.save(PREVIEWS / "export_20261201.csv.png", optimize=True)


def main():
    FILES.mkdir(exist_ok=True)
    PREVIEWS.mkdir(parents=True, exist_ok=True)
    for old in list(FILES.iterdir()) + list(PREVIEWS.iterdir()):
        old.unlink()
    make_photos()
    make_pdfs()
    make_screenshot()
    make_csv()
    make_previews()
    total = sum(money(p["amount"]) for p in purchases)
    by = {}
    for p in purchases:
        by[p["category"]] = by.get(p["category"], Decimal(0)) + money(p["amount"])
    key = {
        "total": float(total),
        "count": len(purchases),
        "byCategory": {k: float(v) for k, v in sorted(by.items(), key=lambda kv: -kv[1])},
        "purchases": sorted(purchases, key=lambda p: p["date"]),
    }
    (HERE / "answer-key.json").write_text(json.dumps(key, indent=2) + "\n")
    size = sum(f.stat().st_size for f in FILES.iterdir())
    print(f"{len(purchases)} purchases, ${total}; files {size / 1e6:.2f} MB")
    print(json.dumps(key["byCategory"], indent=2))


if __name__ == "__main__":
    os.environ.setdefault("SOURCE_DATE_EPOCH", "1795000000")
    main()
