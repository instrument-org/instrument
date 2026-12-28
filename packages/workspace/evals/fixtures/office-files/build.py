"""Builds the read-office evals' attachments, beside this file.

Every person, place and amount here is invented.

    uv run --with python-docx --with python-pptx --with openpyxl --with pillow python build.py

`hall-bookings.xls` is `hall-bookings.xlsx` through `office convert --to xls`.
"""

import io, random
from datetime import date, timedelta
from pathlib import Path
from docx import Document
from docx.oxml import parse_xml, OxmlElement
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor as PRGB
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.util import Inches as PI, Pt as PP
from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import PatternFill

HERE = Path(__file__).resolve().parent
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


def inserted(text, who):
    return parse_xml(
        f'<w:ins {W} w:id="{random.randint(100, 9999)}" w:author="{who}" w:date="2026-11-03T10:00:00Z"><w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:ins>'
    )


def deleted(text, who):
    return parse_xml(
        f'<w:del {W} w:id="{random.randint(100, 9999)}" w:author="{who}" w:date="2026-11-03T10:00:00Z"><w:r><w:delText xml:space="preserve">{text}</w:delText></w:r></w:del>'
    )


def club_rules():
    d = Document()
    d.add_heading("Heron Lane Rowing Club: rules", 1)
    for i, t in enumerate(
        [
            "Members pay their subscription by 1 March.",
            "Boats go back on the rack they came from.",
            "Juniors row with an adult on the bank.",
        ],
        1,
    ):
        d.add_paragraph(f"{i}. {t}")
    p = d.add_paragraph("4. A general meeting needs at least ")
    p._p.append(deleted("twelve", "Petra Lindqvist"))
    p._p.append(inserted("eighteen", "Petra Lindqvist"))
    r = OxmlElement("w:r")
    t = OxmlElement("w:t")
    t.set(qn("xml:space"), "preserve")
    t.text = " members present to vote."
    r.append(t)
    p._p.append(r)
    d.add_paragraph("5. The committee meets on the first Monday of the month.")
    p = d.add_paragraph("6. Guests may row ")
    run = p.add_run("twice a season")
    p.add_run(" at no charge.")
    d.add_comment(
        run,
        text="Can we make this three? The Kestrel crew asked.",
        author="Dov Amari",
        initials="DA",
    )
    p = d.add_paragraph()
    p._p.append(deleted("7. The slipway is closed on Sundays.", "Petra Lindqvist"))
    d.add_paragraph("8. The treasurer reports in May.")
    d.save(HERE / "club-rules.docx")


TXBX = """<w:r %s xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing"><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251659264" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>3200000</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>100000</wp:posOffset></wp:positionV><wp:extent cx="2400000" cy="800000"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="7" name="Text Box 7"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2400000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFE9C7"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="B45309"/></a:solidFill></a:ln></wps:spPr><wps:txbx><w:txbxContent><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>%s</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr rot="0" lIns="91440" tIns="45720" rIns="91440" bIns="45720"/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>"""


def notice():
    d = Document()
    d.sections[0].header.paragraphs[
        0
    ].text = "DRAFT 3: not to be sent before the parish clerk signs it off"
    d.sections[0].footer.paragraphs[0].text = "Questions to Ilse Moran, 01632 960 417"
    d.add_heading("Bridge survey at Cooper's Ford", 1)
    p = d.add_paragraph("Dear neighbor,")
    p._p.append(
        parse_xml(
            TXBX % (W, "NEW DATE: the survey is now on Thursday 21 May, 7 am to noon")
        )
    )
    d.add_paragraph(
        "Engineers will survey the bridge on Tuesday 12 May from 8 am. The lane will be shut to cars while they work, and people on foot can cross with a marshal."
    )
    d.add_paragraph(
        "Bins will be collected from the top of the lane that day. Please leave them out by 7 am."
    )
    d.save(HERE / "bridge-notice.docx")


def font(n):
    for f in (
        "/System/Library/Fonts/Helvetica.ttc",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
    ):
        try:
            return ImageFont.truetype(f, n)
        except OSError:
            pass
    return ImageFont.load_default()


def bars(values, title):
    im = Image.new("RGB", (1200, 640), "white")
    dr = ImageDraw.Draw(im)
    dr.text((60, 20), title, fill="black", font=font(30))
    for v in range(0, 101, 20):
        y = 560 - v * 4.6
        dr.line((90, y, 1160, y), fill="#ccc")
        dr.text((40, y - 14), str(v), fill="black", font=font(22))
    step = 1060 / len(values)
    for i, (k, v) in enumerate(values):
        x = 100 + i * step
        dr.rectangle((x + 10, 560 - v * 4.6, x + step - 16, 560), fill="#3b7a57")
        dr.text((x + 10, 575), k, fill="black", font=font(20))
    b = io.BytesIO()
    im.save(b, "PNG")
    b.seek(0)
    return b


SENT = [
    "The beds near the wall were dug over and left for a week.",
    "Netting went up in good time and held through the wind.",
    "The pump was serviced and the filter changed.",
    "Two trays were lost to slugs and sown again.",
    "The path was swept and the edges cut back.",
    "Water was carried by hand on four days.",
]


def orchard():
    random.seed(4)
    d = Document()
    d.add_heading("Orchard year book 2025", 1)
    months = "January February March April May June July August September October November December".split()
    for i, m in enumerate(months):
        d.add_heading(m, 2)
        for _ in range(14):
            d.add_paragraph(" ".join(random.choice(SENT) for _ in range(6)))
        if m == "September":
            d.add_paragraph("Baskets picked by variety are shown in the figure.")
            d.add_picture(
                bars(
                    [
                        ("Russet", 34),
                        ("Pippin", 58),
                        ("Bramley", 81),
                        ("Laxton", 22),
                        ("Costard", 47),
                    ],
                    "Baskets picked, September",
                ),
                width=Inches(6),
            )
        if m == "October":
            d.add_paragraph(
                "The cider press broke on 14 October and the repair by Hollis and Daughter cost 286 pounds."
            )
        d.add_page_break()
    d.save(HERE / "orchard-year-book.docx")


def deck():
    p = Presentation()
    p.slide_width, p.slide_height = PI(13.333), PI(7.5)
    title, blank = p.slide_layouts[5], p.slide_layouts[5]

    def s(t):
        x = p.slides.add_slide(title)
        x.shapes.title.text = t
        return x

    def body(x, lines):
        b = x.shapes.add_textbox(PI(1), PI(2), PI(11), PI(4)).text_frame
        for i, l in enumerate(lines):
            (b.paragraphs[0] if i == 0 else b.add_paragraph()).text = l
        for q in b.paragraphs:
            q.font.size = PP(26)

    body(
        s("Lantern Quay market: autumn plan"),
        ["For the stallholders' meeting, 4 September"],
    )
    x = s("Visitors by month")
    cd = CategoryChartData()
    cd.categories = ["Apr", "May", "Jun", "Jul", "Aug"]
    cd.add_series("Visitors", (2150, 2900, 3480, 5120, 4390))
    x.shapes.add_chart(
        XL_CHART_TYPE.COLUMN_CLUSTERED, PI(1), PI(1.7), PI(11), PI(5.2), cd
    )
    x = s("Pitch fees")
    body(
        x, ["Fees stay the same until the end of the year", "A review in the new year"]
    )
    x.notes_slide.notes_text_frame.text = "Say out loud: from January a corner pitch goes from 42 to 48 a day. Don't put the figure on the slide."
    x = s("If the quay is closed")
    body(x, ["Move to the school yard, 30 pitches only", "Decide by 20 September"])
    x._element.set("show", "0")
    x = s("Who runs what")
    boxes = {}
    for name, l, t in [
        ("Imani Sorel", 5.6, 1.8),
        ("Rolf Adeyemi", 2.2, 3.7),
        ("Tess Quill", 8.8, 3.7),
        ("Jun Park", 0.8, 5.7),
        ("Mo Castell", 4.6, 5.7),
        ("Vera Ruiz", 9.2, 5.7),
    ]:
        b = x.shapes.add_shape(
            MSO_SHAPE.ROUNDED_RECTANGLE, PI(l), PI(t), PI(2.3), PI(0.8)
        )
        b.text_frame.text = name
        boxes[name] = (l, t)
    for a, b in [
        ("Imani Sorel", "Rolf Adeyemi"),
        ("Imani Sorel", "Tess Quill"),
        ("Rolf Adeyemi", "Jun Park"),
        ("Tess Quill", "Mo Castell"),
        ("Tess Quill", "Vera Ruiz"),
    ]:
        c = x.shapes.add_connector(
            MSO_CONNECTOR.STRAIGHT,
            PI(boxes[a][0] + 1.15),
            PI(boxes[a][1] + 0.8),
            PI(boxes[b][0] + 1.15),
            PI(boxes[b][1]),
        )
        c.line.width = PP(3)
        c.line.color.rgb = PRGB(0x33, 0x33, 0x33)
    x = s("What sold in August")
    x.shapes.add_picture(
        bars(
            [
                ("Bread", 72),
                ("Plants", 41),
                ("Pots", 18),
                ("Cheese", 63),
                ("Prints", 27),
            ],
            "Share of stalls that sold out, %",
        ),
        PI(1.5),
        PI(1.6),
        width=PI(10),
    )
    p.save(HERE / "quay-market.pptx")


def sheets():
    red, yel = (
        PatternFill("solid", fgColor="F4B6B6"),
        PatternFill("solid", fgColor="FFF2B3"),
    )
    wb = Workbook()
    ws = wb.active
    ws.title = "Bookings"
    ws.append(["Red rows are canceled. Yellow rows still owe a deposit."])
    ws.append(["Date", "Hall user", "Room", "Fee"])
    rows = [
        ("Tern Choir", "Main", 60, None),
        ("Chess Circle", "Side", 25, "r"),
        ("Yoga with Pell", "Main", 45, "y"),
        ("Seed Swap", "Main", 80, None),
        ("Fiddle Club", "Side", 25, "r"),
        ("Model Boats", "Side", 25, None),
        ("Lace Group", "Side", 20, "y"),
        ("Quiz Night", "Main", 90, "r"),
        ("Bee Keepers", "Side", 30, None),
    ]
    for i, (w, r, f, m) in enumerate(rows):
        ws.append([date(2026, 3, 2) + timedelta(days=3 * i), w, r, f])
        for c in ws[ws.max_row]:
            if m:
                c.fill = red if m == "r" else yel
        ws.cell(ws.max_row, 1).number_format = "d mmm yyyy"
        ws.cell(ws.max_row, 4).number_format = "£#,##0.00"
    ws["D6"].comment = Comment("Agreed 70 with Lorna, invoice needs changing", "Hal")
    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 24
    wb.save(HERE / "hall-bookings.xlsx")

    wb = Workbook()
    ws = wb.active
    ws.title = "Costs"
    ws.append(["Item", "Quantity", "Price each", "Total"])
    items = [
        ("Oak posts", 24, 11.5),
        ("Rails", 60, 6.25),
        ("Gate", 1, 140),
        ("Hinges", 4, 7.75),
        ("Gravel, bags", 35, 4.8),
        ("Concrete, bags", 18, 6.9),
        ("Screws, boxes", 5, 9.4),
        ("Wood oil", 3, 22),
    ]
    for i, (n, q, pr) in enumerate(items, 2):
        ws.append([n, q, pr, 175.0 if n == "Gravel, bags" else f"=B{i}*C{i}"])
    ws.append(["Total", None, None, "=SUM(D2:D9)"])
    for r in range(2, 11):
        for c in "CD":
            ws[f"{c}{r}"].number_format = "$#,##0.00"
    ws.row_dimensions[8].hidden = True
    h = wb.create_sheet("Old quotes")
    h.append(["Supplier", "Quote"])
    h.append(["Marsh Timber", 1190])
    h.append(["Dale Fencing", 1345])
    h.sheet_state = "hidden"
    ws.column_dimensions["A"].width = 20
    wb.save(HERE / "fence-costs.xlsx")

    random.seed(12)
    wb = Workbook()
    wb.remove(wb.active)
    lanes = ["Fern Lane", "Dock Road", "Station Yard", "Hill Farm"]
    tot = 0
    for y in (2023, 2024, 2025):
        ws = wb.create_sheet(str(y))
        ws.append(["Date", "Depot", "Kind", "Liters", "Paid"])
        for i in range(2600):
            l = random.choice(lanes)
            paid = round(random.uniform(12, 190), 2)
            ws.append(
                [
                    date(y, 1, 1) + timedelta(days=i % 365),
                    l,
                    random.choice(["Diesel", "Petrol", "Oil"]),
                    random.randint(5, 120),
                    paid,
                ]
            )
            if y == 2025 and l == "Fern Lane":
                tot += paid
    ws = wb.create_sheet("Notes")
    ws.append(["Depot codes were renamed in 2024: Station Yard was Goods Yard."])
    wb.save(HERE / "fuel-ledger.xlsx")
    print("fern lane 2025", round(tot, 2))


club_rules()
notice()
orchard()
deck()
sheets()
