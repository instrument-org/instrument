"""Draws `Christmas labels.doc`, the label-sheet eval's attachment.

A 3-across address-label table on Letter paper, laid out the way label
templates in Word are (label, gutter, label, gutter, label columns, 1 in
rows), filled the way a file reused every year ends up. The geometry is a
little off Avery 5160's published measurements (0.255 in left margin, 0.135 in
gutters), as such templates often are. The addresses are invented.

    uv run --with python-docx python3 -I make-labels-doc.py labels.docx
    soffice --headless --convert-to doc:"MS Word 97" labels.docx
    mv labels.doc "Christmas labels.doc"
"""

import sys

from docx import Document
from docx.enum.table import WD_ROW_HEIGHT_RULE, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches, Pt

ENTRIES = [
    ["Margaret & Tom Hollis", "14 Birch Lane", "Springfield, OR 97477"],
    ["Robert and Ann Delaney", "202 Maple Ave, Apt 3B", "Lakewood, CO 80226"],
    ["Eleanor Vance", "640 Lakeshore Blvd", "Fairview, NC 28730"],
    ["The Okafor Family", "315 Cedar Hollow Road", "Riverside, IA 52327"],
    ["Walter Pierce", "88 Harbor View Rd", "Greenville, OH 45331"],
    ["Doris Kemper", "37 Chestnut Dr", "SPRINGFIELD OR 97477"],
    ["James & Patricia Whitfield", "9 Juniper Way", "Lakewood, CO 80226"],
    ["Ruth and Harold Lang", "21 Elm Terrace", "Fairview NC 28730"],
    ["Florence Adair", "1190 Willow St.", "Riverside, IA 52327"],
    ["STRUCK", "Harold Jensen", "51 Mill St", "Greenville, OH 45331"],
    ["The Marchetti Family", "5 Orchard Ct", "Greenville, OH 45331"],
    ["Dr. & Mrs. Bartholomew Featherstonehaugh-Whitley", "4471 Old Mill Pond Road", "Hendersonville, NC 28792"],
    ["Gladys Pruitt", "Sunrise Senior Living", "Room 214, 1200 Oak Park Blvd", "Eugene, OR 97401"],
    ["Peter & Joan Lindqvist", "77 Rue Saint-Denis", "Montréal, QC H2X 3K8", "CANADA"],
    ["Bev Castellano", "PO Box 412", "Fairview, NC 28730"],
    ["BLANK"],
    ["Sam and Lou Brennan", "18 Sycamore Ln", "Lakewood, CO 80226"],
    ["Irene Novak", "2 Hilltop Rd", "Greenville OH 45331"],
    ["Mr. and Mrs. Gerald Fong", "603 Beacon St", "Springfield, OR 97477"],
    ["The Abernathys", "250 Quail Run", "Riverside, IA 52327"],
    ["Lillian Moss", "31 Ferry St Apt 2", "Eugene, OR 97401"],
    ["Frank & Edie Russo", "940 Pine Crest Dr", "Hendersonville, NC 28792"],
    ["Carol Whitaker", "12 Linden Pl", "Fairview, NC 28730"],
    ["The Nguyen Family", "4 Lark St", "Lakewood, CO 80226"],
    ["Arthur Bell", "77 Granite Way", "Greenville, OH 45331"],
    ["Maureen O’Shea", "15 Kilkenny Ct", "Springfield, OR 97477"],
    ["Paul & Debbie Hartman", "309 Summit Ave", "Riverside, IA 52327"],
    ["Agnes Tolliver", "66 Creekside Ln", "Eugene, OR 97401"],
    ["The Delgado Family", "1420 Vista Del Sol", "Hendersonville, NC 28792"],
    ["NOTE", "Bakers from church??", "ask Ruth for address"],
    # The second sheet.
    ["Betty Shaw", "8 Bluebird Ln", "Fairview, NC 28730"],
    ["Rose & Vincent Amato", "720 Garden Ct", "Lakewood, CO 80226"],
    ["Kay Sorensen", "3 Wren Way", "Springfield, OR 97477"],
    ["Norma & Dick Pfeiffer", "118 Prairie Rd", "Riverside, IA 52327"],
    ["June Halvorsen", "90 Seaview Dr", "Eugene, OR 97401"],
]

LABEL = Inches(2.625)
GUTTER = Inches(0.135)

doc = Document()
section = doc.sections[0]
section.page_width, section.page_height = Inches(8.5), Inches(11)
section.top_margin, section.bottom_margin = Inches(0.5), Inches(0)
section.left_margin, section.right_margin = Inches(0.255), Inches(0.1)
style = doc.styles["Normal"]
style.font.name = "Arial"
style.font.size = Pt(10)
style.paragraph_format.space_after = Pt(0)

table = doc.add_table(rows=20, cols=5)
table.alignment = WD_TABLE_ALIGNMENT.LEFT
table.autofit = False
for index, column in enumerate(table.columns):
    column.width = GUTTER if index % 2 else LABEL
for row in table.rows:
    row.height = Inches(1)
    row.height_rule = WD_ROW_HEIGHT_RULE.EXACTLY
    for index, cell in enumerate(row.cells):
        cell.width = GUTTER if index % 2 else LABEL

cells = [table.cell(row, column) for row in range(20) for column in (0, 2, 4)]
for cell, entry in zip(cells, ENTRIES):
    kind = entry[0] if entry[0] in ("STRUCK", "BLANK", "NOTE") else None
    lines = entry[1:] if kind else entry
    paragraph = cell.paragraphs[0]
    paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
    paragraph.paragraph_format.left_indent = Inches(0.07)
    for index, line in enumerate(lines):
        run = paragraph.add_run(line)
        run.font.strike = kind == "STRUCK"
        if index < len(lines) - 1:
            run.add_break()

# Word ends every document with a paragraph; without one, LibreOffice's
# Word 97 export drops a table that ends the document.
doc.add_paragraph()
doc.save(sys.argv[1])
