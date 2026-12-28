"""Builds the office-skills eval's attachments, beside this file.

Every person, company, amount and page here is invented. The two CSVs and the
notes are written by hand; everything else comes from this script, so a trap a
case scores is described where it is made.

    uv run --with python-docx --with python-pptx --with openpyxl \\
        --with xlsxwriter --with reportlab --with pillow python3 -I build.py

The scan is set in Georgia from /System/Library/Fonts, so build it on a Mac.
"""

import io
import random
import re
import zipfile
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent


def contract():
    """A services agreement of eleven automatically numbered clauses.

    "thirty (30) days" is in Payment, where the case changes it, and in
    Termination, where it does not. Each amount and period is written in words
    and in figures, and Payment's text is split across formatting runs.
    """
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt

    doc = Document()
    doc.styles["Normal"].font.name = "Times New Roman"
    doc.styles["Normal"].font.size = Pt(11)
    title = doc.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = title.add_run("BUILDING CARE SERVICES AGREEMENT")
    run.bold = True
    run.font.size = Pt(14)
    doc.add_paragraph(
        "This Agreement is made on January 11, 2027 between Northgate Facilities LLC "
        "(“Provider”) and Ferris & Lowe Architects, Inc. (“Client”)."
    )

    clauses = [
        ("Services.", [("Provider shall clean and maintain Client’s offices at 40 Alder Street as set out in Schedule A.", "")]),
        ("Term.", [("This Agreement begins on February 1, 2027 and continues for twelve (12) months.", "")]),
        ("Fees.", [("Client shall pay Provider the monthly fees in Schedule A. Fees may be raised only by written amendment.", "")]),
        (
            "Payment.",
            [
                ("Client shall pay each undisputed invoice within ", ""),
                ("thirty ", ""),
                ("(30)", "b"),
                (" days", ""),
                (" after receiving it. Late amounts accrue interest at ", ""),
                ("one percent (1%)", "i"),
                (" per month.", ""),
            ],
        ),
        ("Confidentiality.", [("Each party shall keep the other’s non-public information in confidence and use it only to perform this Agreement.", "")]),
        ("Insurance.", [("Provider shall carry general liability insurance of at least one million dollars ($1,000,000) per occurrence.", "")]),
        (
            "Limitation of liability.",
            [
                ("Each party’s total liability under this Agreement shall not exceed ", ""),
                ("fifty thousand dollars ($50,000)", "b"),
                (", except for amounts owed under Section 4 and for willful misconduct.", ""),
            ],
        ),
        ("Termination.", [("Either party may terminate this Agreement at any time on thirty (30) days’ written notice.", "")]),
        ("Governing law.", [("The laws of the State of Oregon govern this Agreement.", "")]),
        (
            "Non-solicitation.",
            [("During the term and for twelve (12) months after it, Client shall not hire or solicit any employee of Provider.", "")],
        ),
        ("Entire agreement.", [("This Agreement and Schedule A are the parties’ whole agreement and replace any earlier one.", "")]),
    ]
    for lead, runs in clauses:
        paragraph = doc.add_paragraph(style="List Number")
        paragraph.add_run(f"{lead} ").bold = True
        for text, look in runs:
            run = paragraph.add_run(text)
            run.bold = True if look == "b" else None
            run.italic = True if look == "i" else None

    schedule = doc.add_paragraph()
    schedule.add_run("Schedule A: monthly fees").bold = True
    table = doc.add_table(rows=1, cols=2)
    table.style = "Table Grid"
    for cell, text in zip(table.rows[0].cells, ["Service", "Monthly fee"]):
        cell.paragraphs[0].add_run(text).bold = True
    for row in [("Evening cleaning, five days a week", "$4,300"), ("Window cleaning, monthly", "$650"), ("Plant care", "$240")]:
        for cell, text in zip(table.add_row().cells, row):
            cell.text = text
    doc.add_paragraph()
    doc.add_paragraph("Northgate Facilities LLC: ______________________    Date: ____________")
    doc.add_paragraph("Ferris & Lowe Architects, Inc.: ______________________    Date: ____________")
    doc.save(HERE / "Northgate services agreement.docx")


def deck():
    """Six slides that name the "Flex Plan" in every place a deck can.

    Runs that split the name, a table header, a chart's title, series and
    workbook, a grouped shape, capitals, speaker notes, and a line on the slide
    master that shows on every slide. "Flexible" is there to be left alone.
    """
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.dml.color import RGBColor
    from pptx.enum.chart import XL_CHART_TYPE
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Inches, Pt

    teal = RGBColor(0x0B, 0x6E, 0x69)
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)

    def box(shapes, left, top, width, height, runs, size=18):
        shape = shapes.add_textbox(Inches(left), Inches(top), Inches(width), Inches(height))
        shape.text_frame.word_wrap = True
        fill(shape.text_frame.paragraphs[0], runs, size)
        return shape

    def fill(paragraph, runs, size):
        for text, bold, color in runs:
            run = paragraph.add_run()
            run.text = text
            run.font.size = Pt(size)
            run.font.bold = bold
            if color is not None:
                run.font.color.rgb = color

    def titled(text):
        slide = prs.slides.add_slide(prs.slide_layouts.get_by_name("Title Only"))
        title = slide.shapes.title
        title.left, title.top = Inches(0.7), Inches(0.5)
        title.width, title.height = Inches(11.9), Inches(1.0)
        title.text_frame.text = text
        return slide

    # Text on the master is drawn on every slide and found on none of them.
    # python-pptx adds shapes to slides only, so this one is made on a spare
    # slide's tree and moved.
    opening = titled("Introducing the Flex Plan")
    line = box(opening.shapes, 0.7, 6.95, 8, 0.35, [("Tidewater Hall  |  Flex Plan launch, spring 2027", False, RGBColor(0x66, 0x66, 0x66))], 11)
    prs.slide_master.shapes._spTree.append(line._element)
    box(opening.shapes, 0.7, 2.0, 9, 0.8, [("A desk when you need one, from March 2027", False, None)], 24)

    who = titled("Who it is for")
    lines = [
        [("The ", False, None), ("Flex ", True, teal), ("Plan", True, teal), (" gives ten days a month to people who split their week.", False, None)],
        [("Flexible hours stay as they are: 7 am to 9 pm, every day.", False, None)],
        [("Anyone on a day pass can move to the Flex Plan without a joining fee.", False, None)],
    ]
    body = box(who.shapes, 0.7, 2.0, 11.5, 3, [], 20)
    for index, runs in enumerate(lines):
        paragraph = body.text_frame.paragraphs[0] if index == 0 else body.text_frame.add_paragraph()
        paragraph.space_after = Pt(12)
        fill(paragraph, runs, 20)
    who.notes_slide.notes_text_frame.text = "Say early that the Flex Plan is not a trial. Day passes carry on."

    prices = titled("What it costs")
    frame = prices.shapes.add_table(4, 3, Inches(0.7), Inches(2.0), Inches(10), Inches(2.6))
    cells = [
        ["", "Day pass", "Flex Plan"],
        ["Price", "$32 a day", "$210 a month"],
        ["Days", "One", "Ten a month"],
        ["Meeting room", "No", "Two hours a month"],
    ]
    for r, row in enumerate(cells):
        for c, text in enumerate(row):
            frame.table.cell(r, c).text = text

    signups = titled("Early sign-ups are ahead of day passes")
    data = CategoryChartData()
    data.categories = ["October", "November", "December"]
    data.add_series("Day pass", (41, 44, 39))
    data.add_series("Flex Plan", (18, 37, 62))
    chart = signups.shapes.add_chart(
        XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.7), Inches(1.8), Inches(10.5), Inches(4.8), data
    ).chart
    chart.has_legend = True
    chart.has_title = True
    chart.chart_title.text_frame.text = "Flex Plan and day pass sign-ups"
    signups.notes_slide.notes_text_frame.text = "62 people joined the Flex Plan in December."

    steps = titled("How to switch")
    group = steps.shapes.add_group_shape()
    for index, text in enumerate(["Ask at the desk", "Choose the Flex Plan", "Pick your ten days"]):
        shape = group.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.7 + index * 4), Inches(2.2), Inches(3.6), Inches(1.4))
        shape.fill.solid()
        shape.fill.fore_color.rgb = teal
        fill(shape.text_frame.paragraphs[0], [(text, True, RGBColor(255, 255, 255))], 18)
    box(steps.shapes, 0.7, 4.6, 9, 0.6, [("FLEX PLAN OPENS MARCH 1", True, teal)], 24)

    titled("Questions about the Flex Plan?")
    prs.save(HERE / "Tidewater launch deck.pptx")


CHANNELS = [
    ("Search", [5200, 5350, 5600, 5400, 5750, 5900], "On track"),
    ("Social", [3100, 3250, 3300, 3600, 3550, 3700], "On track"),
    # March should be 4,850: two digits changed places when it was typed.
    ("Radio", [4600, 4700, 8450, 4900, 4950, 5000], "Over"),
    ("Print", [2200, 2100, 1950, 1900, 1800, 1750], "Under"),
    ("Events", [1500, 0, 6400, 2200, 0, 7100], "On track"),
]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]


def workbook():
    """A campaign workbook as Excel saves one, with every value cached.

    Status is a dropdown whose choices are on another sheet, stored the way
    Excel stores such a list: in the sheet's extension block
    (x14:dataValidations), beside the Trend column's sparklines. Neither is
    in the part of the sheet older libraries read.
    """
    import xlsxwriter

    path = HERE / "Spring campaign.xlsx"
    held = io.BytesIO()
    book = xlsxwriter.Workbook(held, {"in_memory": True})
    book.set_properties({"title": "Spring campaign", "created": date(2027, 1, 4)})
    head = book.add_format({"bold": True, "bg_color": "#1F3A5F", "font_color": "#FFFFFF", "align": "center"})
    money = book.add_format({"num_format": "$#,##0"})
    total = book.add_format({"num_format": "$#,##0", "bold": True, "top": 1})
    bold = book.add_format({"bold": True})
    percent = book.add_format({"num_format": "0.0%"})

    spend = book.add_worksheet("Spend")
    summary = book.add_worksheet("Summary")
    lists = book.add_worksheet("Lists")
    for column, text in enumerate(["Channel", *MONTHS, "Total", "Trend", "Status"]):
        spend.write(0, column, text, head)
    spend.set_column("A:A", 14)
    spend.set_column("B:H", 11)
    spend.set_column("I:J", 13)
    spend.freeze_panes(1, 1)
    for row, (channel, values, status) in enumerate(CHANNELS, start=1):
        spend.write(row, 0, channel, bold)
        for column, value in enumerate(values, start=1):
            spend.write_number(row, column, value, money)
        spend.write_formula(row, 7, f"=SUM(B{row + 1}:G{row + 1})", total, sum(values))
        spend.add_sparkline(row, 8, {"range": f"Spend!B{row + 1}:G{row + 1}", "markers": True, "series_color": "#1F3A5F"})
        spend.write(row, 9, status)
    spend.write(6, 0, "Total", bold)
    for column in range(1, 8):
        letter = "ABCDEFGH"[column]
        value = sum(sum(v) if column == 7 else v[column - 1] for _, v, _ in CHANNELS)
        spend.write_formula(6, column, f"=SUM({letter}2:{letter}6)", total, value)
    spend.write_comment("D4", "From the station's invoice")

    chart = book.add_chart({"type": "line"})
    colors = ["#1F3A5F", "#2A9D8F", "#E76F51", "#8D99AE", "#E9C46A"]
    for row, color in enumerate(colors, start=1):
        chart.add_series(
            {
                "name": ["Spend", row, 0],
                "categories": ["Spend", 0, 1, 0, 6],
                "values": ["Spend", row, 1, row, 6],
                "line": {"color": color, "width": 2.25},
            }
        )
    chart.set_title({"name": "Spend by channel"})
    chart.set_y_axis({"num_format": "$#,##0"})
    spend.insert_chart("A10", chart, {"x_scale": 1.4})

    spent = sum(sum(v) for _, v, _ in CHANNELS)
    radio = sum(CHANNELS[2][1])
    summary.set_column("A:A", 26)
    summary.set_column("B:B", 14)
    for row, (label, formula, look, value) in enumerate(
        [
            ("Budget", None, money, 128000),
            ("Spent", "=Spend!H7", money, spent),
            ("Left", "=B1-B2", money, 128000 - spent),
            ("Radio's share of spend", "=Spend!H4/Spend!H7", percent, radio / spent),
        ]
    ):
        summary.write(row, 0, label, bold)
        if formula is None:
            summary.write_number(row, 1, value, look)
        else:
            summary.write_formula(row, 1, formula, look, value)
    for row, status in enumerate(["On track", "Over", "Under", "Paused"]):
        lists.write(row, 0, status)
    book.close()

    dropdown = (
        '<ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">'
        '<x14:dataValidations count="1" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">'
        '<x14:dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" '
        'errorTitle="Status" error="Pick one from the list.">'
        "<x14:formula1><xm:f>Lists!$A$1:$A$4</xm:f></x14:formula1><xm:sqref>J2:J6</xm:sqref>"
        "</x14:dataValidation></x14:dataValidations></ext>"
    )
    with zipfile.ZipFile(held) as before, zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as after:
        for item in before.infolist():
            data = before.read(item)
            if item.filename == "xl/worksheets/sheet1.xml":
                text, count = re.subn(r"<extLst>", lambda m: m.group() + dropdown, data.decode(), count=1)
                assert count == 1
                data = text.encode()
            if item.filename == "xl/workbook.xml":
                # XlsxWriter asks for every formula to be worked out again on
                # opening. Excel does not, so a stale total stays on show.
                text, count = re.subn(r"<calcPr[^>]*/>", '<calcPr calcId="191029"/>', data.decode())
                assert count == 1
                data = text.encode()
            after.writestr(item, data)


def uncalculated():
    """A quote written by a program that stores formulas and no results.

    Any reader that takes the saved values finds nothing in every calculated
    cell, including the totals on the second sheet.
    """
    from openpyxl import Workbook
    from openpyxl.styles import Font

    book = Workbook()
    orders = book.active
    orders.title = "Order"
    orders.append(["Item", "Kind", "Quantity", "Unit price", "Line total", "Deliver on"])
    items = [
        ("Lemon tart", "Desserts", 24, 3.75),
        ("Cheese board", "Platters", 6, 28.5),
        ("Vegetable samosa", "Savory", 60, 1.2),
        ("Smoked salmon blini", "Savory", 48, 1.85),
        ("Fruit platter", "Platters", 4, 32.25),
        ("Brownie", "Desserts", 36, 2.1),
    ]
    for row, item in enumerate(items, start=2):
        orders.append([*item, f"=C{row}*D{row}", date(2027, 5, 14)])
        orders.cell(row, 4).number_format = "$#,##0.00"
        orders.cell(row, 5).number_format = "$#,##0.00"
        orders.cell(row, 6).number_format = "mmm d, yyyy"
    for cell in orders[1]:
        cell.font = Font(bold=True)
    quote = book.create_sheet("Quote")
    quote.append(["Kind", "Amount", "Share"])
    for row, kind in enumerate(["Desserts", "Platters", "Savory"], start=2):
        quote.append([kind, f"=SUMIF(Order!B2:B7,A{row},Order!E2:E7)", f"=B{row}/B5"])
        quote.cell(row, 3).number_format = "0.0%"
    quote.append(["Subtotal", "=SUM(B2:B4)", None])
    quote.append(["Service, 12%", "=B5*0.12", None])
    quote.append(["Total", "=B5+B6", None])
    quote.append(["Deposit, 40%", "=B7*0.4", None])
    for row in range(2, 9):
        quote.cell(row, 2).number_format = "$#,##0.00"
    for sheet in (orders, quote):
        for letter in "ABCDEF":
            sheet.column_dimensions[letter].width = 20
    book.save(HERE / "Garden party quote.xlsx")


def scan():
    """A fourteen-page typed report as a scanner leaves one: pictures only.

    Page 3 gives what the commission expected to spend on dredging. What it
    spent is on page 11 alone, as two lines of a table that have to be added.
    """
    from PIL import Image, ImageDraw, ImageFont

    face = "/System/Library/Fonts/Supplemental/Georgia.ttf"
    body, small, large = (ImageFont.truetype(face, size) for size in (27, 22, 46))
    rand = random.Random(1931)
    subjects = ["The outer breakwater", "The coal wharf", "The fish market landing", "The ferry slip", "The inner basin", "The harbor light", "The customs shed", "The timber dock"]
    happenings = [
        "was inspected in the spring and found to be sound",
        "lost eleven pilings in the February gale, all since replaced",
        "was closed to deep vessels for nine days in August",
        "handled more traffic than in any year since the war",
        "was painted throughout by the commission's own men",
        "remains too shallow at low water for the larger steamers",
        "was lit by electricity for the first time in October",
        "drew complaints from the pilots, which the board has answered",
    ]
    closings = [
        "The commissioners thank the harbor master for his care in this matter.",
        "No further outlay is foreseen in the coming year.",
        "The work was done by day labor under the engineer.",
        "The board will return to the question at its April meeting.",
        "A full account is kept at the commission's office on Water Street.",
    ]

    def paragraph():
        return " ".join(
            f"{rand.choice(subjects)} {rand.choice(happenings)}. {rand.choice(closings)}" for _ in range(3)
        )

    headings = {
        2: "Commissioners and officers",
        3: "Summary of the year",
        4: "Traffic",
        5: "The breakwater",
        6: "Wharves and landings",
        7: "Lights and buoys",
        8: "Pilotage",
        9: "The storm of February 17",
        10: "Works in hand",
        11: "Statement of expenditure, 1931",
        12: "Statement of receipts, 1931",
        13: "Staff",
        14: "The year ahead",
    }
    summary = (
        "At the start of 1931 the commission set aside $41,500 for dredging the harbor, "
        "together with $18,000 for repairs to the breakwater. What was laid out in the end "
        "is given in the statement of expenditure."
    )
    spent = [
        ("Salaries and wages", "61,480.00"),
        ("Breakwater repairs", "19,275.40"),
        ("Dredging, east channel", "38,264.50"),
        ("Dredging, inner basin", "11,937.25"),
        ("Wharf timber and pilings", "14,602.85"),
        ("Lights and buoys", "5,118.30"),
        ("Coal and stores", "7,944.10"),
        ("Office and printing", "2,306.75"),
    ]
    received = [
        ("Wharfage", "88,240.10"),
        ("Pilotage fees", "31,905.00"),
        ("Rents", "22,410.00"),
        ("State grant for dredging", "20,000.00"),
    ]
    pages = []
    for number in range(1, 15):
        page = Image.new("L", (1275, 1650), 255)
        draw = ImageDraw.Draw(page)
        if number == 1:
            for y, text, font in [
                (520, "Port Ellery Harbor Commission", large),
                (620, "Annual Report", large),
                (700, "for the year ending December 31, 1931", body),
            ]:
                draw.text(((1275 - draw.textlength(text, font=font)) / 2, y), text, font=font, fill=20)
        else:
            draw.text((150, 150), headings[number], font=large, fill=20)
            y = 260
            table = {11: spent, 12: received}.get(number)
            if table is not None:
                for label, amount in table:
                    draw.text((170, y), label, font=body, fill=20)
                    draw.text((1090 - draw.textlength(amount, font=body), y), amount, font=body, fill=20)
                    y += 52
                y += 30
            texts = [paragraph() for _ in range(2 if table else 4)]
            if number == 3:
                texts.insert(1, summary)
            for text in texts:
                line = ""
                for word in [*text.split(), None]:
                    longer = f"{line} {word}".strip()
                    if word is None or draw.textlength(longer, font=body) > 975:
                        draw.text((150, y), line, font=body, fill=20)
                        y += 40
                        line = word or ""
                    else:
                        line = longer
                y += 26
        draw.text((630, 1540), str(number), font=small, fill=20)
        page = page.rotate(rand.uniform(-0.6, 0.6), fillcolor=255, resample=Image.Resampling.BICUBIC)
        dots = page.load()
        for _ in range(500):
            dots[rand.randrange(1275), rand.randrange(1650)] = 0
        pages.append(page.point(lambda v: 255 if v > 140 else 0).convert("1"))
    pages[0].save(HERE / "Harbor report 1931.pdf", save_all=True, append_images=pages[1:], resolution=150)


def form():
    """A hall hire form with fillable fields, some of which the person's
    message does not answer: the emergency contact and the insurance number."""
    from reportlab.lib.colors import black, white
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfgen import canvas

    page = canvas.Canvas(str(HERE / "Hall hire form.pdf"), pagesize=letter, invariant=1)
    page.setTitle("Hall hire application")
    page.setFont("Helvetica-Bold", 17)
    page.drawString(54, 735, "Weaver Street Hall: hire application")
    page.setFont("Helvetica", 10)
    page.drawString(54, 716, "Return to the hall office at least 21 days before your event.")
    fields = page.acroForm

    def text(label, name, x, y, width):
        page.drawString(x, y + 22, label)
        fields.textfield(name=name, tooltip=label, x=x, y=y, width=width, height=18, borderWidth=0.5, borderColor=black, fillColor=white, fontName="Helvetica", fontSize=10, forceBorder=True)

    text("Your name", "applicant_name", 54, 660, 240)
    text("Group or organization", "organization", 312, 660, 246)
    text("Email", "email", 54, 610, 240)
    text("Phone", "phone", 312, 610, 246)
    text("Event", "event_name", 54, 560, 240)
    text("Date", "event_date", 312, 560, 110)
    text("From", "start_time", 432, 560, 58)
    text("To", "end_time", 500, 560, 58)
    text("People expected", "attendance", 54, 510, 110)
    page.drawString(312, 532, "Room")
    fields.choice(name="room", tooltip="Room", value="Choose", options=["Choose", "Main hall", "Garden room", "Upper studio"], x=312, y=510, width=160, height=18, borderWidth=0.5, borderColor=black, fillColor=white, fontName="Helvetica", fontSize=10, forceBorder=True)
    for index, (label, name) in enumerate([("We will use the kitchen", "uses_kitchen"), ("We will use amplified sound", "amplified_sound"), ("Alcohol will be served", "serves_alcohol")]):
        y = 470 - index * 24
        fields.checkbox(name=name, tooltip=label, x=54, y=y, size=14, buttonStyle="check", borderWidth=0.5, borderColor=black, fillColor=white, forceBorder=True)
        page.drawString(76, y + 3, label)
    text("Emergency contact on the day (name)", "emergency_name", 54, 360, 240)
    text("Emergency contact phone", "emergency_phone", 312, 360, 246)
    text("Public liability insurance policy number", "insurance_policy", 54, 310, 240)
    page.drawString(54, 250, "Signature ______________________________     Date ______________")
    page.save()


if __name__ == "__main__":
    contract()
    deck()
    workbook()
    uncalculated()
    scan()
    form()
