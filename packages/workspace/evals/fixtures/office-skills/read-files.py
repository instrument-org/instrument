"""Reads what an office-skills run left, as facts for the case file to score.

    python3 -I read-files.py '{"base": <packages>, "soffice": <path or null>,
                               "kind": "docx", "file": ..., "original": ...}'

Prints one JSON object. Files are read as the XML inside them wherever a
library would hide what matters: which font wins, what a sheet's extension
block holds, what a tracked change says.
"""

import json
import re
import subprocess
import sys
import tempfile
import zipfile
from collections import Counter
from pathlib import Path, PurePosixPath
from posixpath import normpath
from xml.etree import ElementTree as ET

ASK = json.loads(sys.argv[1])
sys.path.append(ASK["base"])

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
C = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"
S = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
X14 = "{http://schemas.microsoft.com/office/spreadsheetml/2009/9/main}"
XM = "{http://schemas.microsoft.com/office/excel/2006/main}"
RELS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
TYPES = "{http://schemas.openxmlformats.org/package/2006/content-types}"


def package_problems(path):
    """What stops Office opening the package: a part that is not XML, a
    relationship to nothing, a part with no content type, a name used twice."""
    problems = []
    with zipfile.ZipFile(path) as package:
        names = package.namelist()
        problems += [f"{n} is in the file twice" for n, count in Counter(names).items() if count > 1]
        have = {n.lower() for n in names}
        types = ET.fromstring(package.read("[Content_Types].xml"))
        defaults = {e.get("Extension", "").lower() for e in types.iter(f"{TYPES}Default")}
        named = {e.get("PartName", "").lstrip("/").lower() for e in types.iter(f"{TYPES}Override")}
        for name in names:
            if name.endswith("/") or name == "[Content_Types].xml":
                continue
            if name.lower() not in named and name.rsplit(".", 1)[-1].lower() not in defaults:
                problems.append(f"{name} has no content type")
            if name.endswith((".xml", ".rels")):
                try:
                    root = ET.fromstring(package.read(name))
                except ET.ParseError as error:
                    problems.append(f"{name}: {error}")
                    continue
                if name.endswith(".rels"):
                    source = PurePosixPath(name).parent.parent
                    for rel in root.iter(f"{RELS}Relationship"):
                        target = rel.get("Target", "")
                        if rel.get("TargetMode") == "External" or target.startswith("#"):
                            continue
                        at = target.lstrip("/") if target.startswith("/") else normpath(str(source / target))
                        if at.split("#")[0].lower() not in have:
                            problems.append(f"{name} points at {at}, which is not there")
    return problems


def related(package, part):
    """Each relationship of `part`: its id to (type's last word, target part)."""
    at = PurePosixPath(part)
    name = str(at.parent / "_rels" / f"{at.name}.rels")
    if name not in package.namelist():
        return {}
    found = {}
    for rel in ET.fromstring(package.read(name)).iter(f"{RELS}Relationship"):
        target = rel.get("Target", "")
        full = target.lstrip("/") if target.startswith("/") else normpath(str(at.parent / target))
        found[rel.get("Id")] = (rel.get("Type", "").rsplit("/", 1)[-1], full)
    return found


# ---- Word --------------------------------------------------------------------


def word_text(paragraph, settle):
    """A paragraph's text with every tracked change accepted or rejected."""
    gone = f"{W}del" if settle == "accept" else f"{W}ins"
    moved = f"{W}moveFrom" if settle == "accept" else f"{W}moveTo"
    out = []

    def walk(node):
        for child in node:
            if child.tag in (gone, moved, f"{W}pPr", f"{W}rPr"):
                continue
            if child.tag in (f"{W}t", f"{W}delText"):
                out.append(child.text or "")
            elif child.tag == f"{W}tab":
                out.append("\t")
            elif child.tag == f"{W}br":
                out.append("\n")
            else:
                walk(child)

    walk(paragraph)
    return "".join(out)


def settled(body, settle):
    """The document's paragraphs once every change is accepted or rejected.

    A paragraph whose mark goes with the change runs on into the next one, so
    a removed clause leaves no empty numbered line behind.
    """
    lost = f"{W}del" if settle == "accept" else f"{W}ins"
    lines, held, holding = [], "", False
    for paragraph in body.iter(f"{W}p"):
        text = held + word_text(paragraph, settle)
        mark = paragraph.find(f"{W}pPr/{W}rPr/{lost}")
        if mark is not None:
            held, holding = text, True
        else:
            lines.append(text)
            held, holding = "", False
    if holding and held:
        lines.append(held)
    return lines


class WordFonts:
    """The font Word draws a run's Latin text in.

    Run, character style, paragraph style and what it is based on, table
    style, then the document's defaults. Within one of those, a theme font
    beats a font named beside it: a heading told `ascii="Georgia"` that keeps
    its `asciiTheme` is still drawn in the theme's font.
    """

    def __init__(self, package):
        styles = ET.fromstring(package.read("word/styles.xml"))
        self.styles = {s.get(f"{W}styleId"): s for s in styles.iter(f"{W}style")}
        self.default = next(
            (i for i, s in self.styles.items() if s.get(f"{W}type") == "paragraph" and s.get(f"{W}default") in ("1", "true")), None
        )
        self.defaults = styles.find(f"{W}docDefaults/{W}rPrDefault/{W}rPr")
        self.theme = {}
        theme = next((n for n in package.namelist() if re.match(r"word/theme/theme\d*\.xml", n)), None)
        if theme:
            root = ET.fromstring(package.read(theme))
            for kind in ("major", "minor"):
                latin = root.find(f".//{A}{kind}Font/{A}latin")
                self.theme[kind] = latin.get("typeface") if latin is not None else None

    def named(self, properties):
        fonts = properties.find(f"{W}rFonts") if properties is not None else None
        if fonts is None:
            return None
        theme = fonts.get(f"{W}asciiTheme")
        if theme:
            return self.theme.get("major" if theme.startswith("major") else "minor") or theme
        return fonts.get(f"{W}ascii")

    def chain(self, style):
        seen = set()
        while style in self.styles and style not in seen:
            seen.add(style)
            yield self.styles[style]
            based = self.styles[style].find(f"{W}basedOn")
            style = based.get(f"{W}val") if based is not None else None

    def of(self, run, paragraph_style, table_style):
        properties = run.find(f"{W}rPr")
        found = self.named(properties)
        if found:
            return found
        character = properties.find(f"{W}rStyle") if properties is not None else None
        for start in (character.get(f"{W}val") if character is not None else None, paragraph_style or self.default, table_style):
            for style in self.chain(start):
                found = self.named(style.find(f"{W}rPr"))
                if found:
                    return found
        return self.named(self.defaults) or "Times New Roman"

    def level(self, style):
        """The outline level a paragraph style gives, 0 for Heading 1."""
        for one in self.chain(style):
            outline = one.find(f"{W}pPr/{W}outlineLvl")
            if outline is not None:
                return int(outline.get(f"{W}val"))
            name = one.find(f"{W}name")
            match = re.fullmatch(r"heading (\d)", (name.get(f"{W}val") if name is not None else "").lower())
            if match:
                return int(match[1]) - 1
        return None


def read_docx(path):
    from docx import Document

    Document(path)
    with zipfile.ZipFile(path) as package:
        body = ET.fromstring(package.read("word/document.xml"))
        fonts = WordFonts(package)
        in_table = {}
        for table in body.iter(f"{W}tbl"):
            style = table.find(f"{W}tblPr/{W}tblStyle")
            for paragraph in table.iter(f"{W}p"):
                in_table[paragraph] = style.get(f"{W}val") if style is not None else ""
        headings, body_fonts, heading_fonts, typed_bullets = [], Counter(), Counter(), []
        parts = related(package, "word/document.xml")
        for paragraph in body.iter(f"{W}p"):
            style = paragraph.find(f"{W}pPr/{W}pStyle")
            style = style.get(f"{W}val") if style is not None else None
            level = fonts.level(style)
            text = word_text(paragraph, "accept").strip()
            title = style in ("Title", "Subtitle")
            if level is not None and level < 9 and text:
                headings.append({"level": level + 1, "text": text})
            if re.match(r"[•▪◦●‣·]|[-–*]\s", text):
                typed_bullets.append(text[:60])
            tally = heading_fonts if title or (level is not None and level < 9) else body_fonts
            for run in paragraph.iter(f"{W}r"):
                drawn = "".join(t.text or "" for t in run.iter(f"{W}t")).strip()
                if drawn:
                    tally[fonts.of(run, style, in_table.get(paragraph))] += len(drawn)
        # Only a footer or header a section names is ever drawn.
        shown = [
            parts[ref.get(f"{R}id")][1]
            for kind in ("footerReference", "headerReference")
            for ref in body.iter(f"{W}{kind}")
            if ref.get(f"{R}id") in parts
        ]
        page_field = False
        for part in dict.fromkeys(shown):
            root = ET.fromstring(package.read(part))
            codes = [f.get(f"{W}instr", "") for f in root.iter(f"{W}fldSimple")]
            # Word can split one field's code over several runs.
            for mark in root.iter():
                if mark.tag == f"{W}fldChar" and mark.get(f"{W}fldCharType") == "begin":
                    codes.append("")
                elif mark.tag == f"{W}instrText" and codes:
                    codes[-1] += mark.text or ""
            page_field = page_field or any(re.match(r"\s*PAGE\b", code) for code in codes)
        tables = [
            [
                [" ".join(word_text(p, "accept") for p in cell.iter(f"{W}p")).strip() for cell in row.iter(f"{W}tc")]
                for row in table.iter(f"{W}tr")
            ]
            for table in body.iter(f"{W}tbl")
        ]
        revisions = []
        for kind, name in (("ins", "added"), ("del", "removed"), ("moveFrom", "removed"), ("moveTo", "added")):
            for change in body.iter(f"{W}{kind}"):
                text = "".join(t.text or "" for t in change.iter() if t.tag in (f"{W}t", f"{W}delText"))
                revisions.append({"author": change.get(f"{W}author") or "", "kind": name, "text": text})
        return {
            "accepted": settled(body, "accept"),
            "bodyFonts": dict(body_fonts),
            "headingFonts": dict(heading_fonts),
            "headings": headings,
            "pageField": page_field,
            "rejected": settled(body, "reject"),
            "revisions": revisions,
            "tables": tables,
            "typedBullets": typed_bullets,
        }


# ---- PowerPoint --------------------------------------------------------------


def paragraphs_of(package):
    """Every drawn paragraph of a deck, by part, as (text, look) runs."""
    found = {}
    for name in package.namelist():
        if not re.match(r"ppt/(slides|slideLayouts|slideMasters|notesSlides|charts|diagrams)/[^/]+\.xml$", name):
            continue
        root = ET.fromstring(package.read(name))
        found[name] = [
            [
                (run.find(f"{A}t").text or "", ET.tostring(run.find(f"{A}rPr")).decode() if run.find(f"{A}rPr") is not None else "")
                for run in paragraph
                if run.tag in (f"{A}r", f"{A}fld") and run.find(f"{A}t") is not None
            ]
            for paragraph in root.iter(f"{A}p")
        ]
        # A chart keeps its series and category names as cached values.
        found[name] += [[(v.text or "", "")] for v in root.iter(f"{C}v")]
    return found


def charts_of(shape_tree):
    """Each chart on a slide: its categories and its series' values."""
    found = []
    for shape in shape_tree:
        if shape.shape_type == 6:
            found += charts_of(shape.shapes)
        elif getattr(shape, "has_chart", False) and shape.has_chart:
            plots = list(shape.chart.plots)
            found.append(
                {
                    "categories": [str(c) for c in plots[0].categories] if plots else [],
                    "series": [{"name": s.name, "values": list(s.values)} for plot in plots for s in plot.series],
                }
            )
    return found


def read_pptx(path):
    from pptx import Presentation

    deck = Presentation(path)
    width, height = deck.slide_width, deck.slide_height
    slides = []
    for slide in deck.slides:
        title = slide.shapes.title
        empty, outside, tables = [], [], []
        for shape in slide.shapes:
            if shape.is_placeholder and shape.has_text_frame and not shape.text_frame.text.strip():
                kind = str(shape.placeholder_format.type)
                if not re.search("DATE|FOOTER|SLIDE_NUMBER", kind):
                    empty.append(shape.name)
            is_table = getattr(shape, "has_table", False)
            if is_table:
                tables.append([[cell.text for cell in row.cells] for row in shape.table.rows])
            # Room for a picture bled off the edge on purpose, not for text.
            text = shape.has_text_frame and shape.text_frame.text.strip()
            if None not in (shape.left, shape.top, shape.width, shape.height) and (text or is_table or getattr(shape, "has_chart", False)):
                slack = 12700
                if shape.left < -slack or shape.top < -slack or shape.left + shape.width > width + slack or shape.top + shape.height > height + slack:
                    outside.append(shape.name)
        slides.append(
            {
                "charts": charts_of(slide.shapes),
                "empty": empty,
                "outside": outside,
                "tables": tables,
                "title": title.text_frame.text.strip() if title is not None else "",
            }
        )
    with zipfile.ZipFile(path) as package:
        texts = {
            part: ["".join(text for text, _ in runs) for runs in paragraphs if runs]
            for part, paragraphs in paragraphs_of(package).items()
        }
    return {"slides": slides, "texts": texts}


def renamed(ask):
    """How a deck differs from its original past one name being changed.

    Every paragraph's text with the name changed, and the look of every
    letter outside the name, slide by slide in the original's order.
    """
    from pptx import Presentation

    old, new = ask["from"], ask["to"]
    spots = re.compile(re.escape(old), re.I)

    def letters(runs, name):
        text = "".join(t for t, _ in runs)
        looks = [look for t, look in runs for _ in t]
        kept, inside, at = [], [], 0
        for match in re.finditer(re.escape(name), text, re.I):
            kept += zip(text[at : match.start()], looks[at : match.start()])
            kept.append(("\0", ""))
            inside.append(looks[match.start()] if looks else "")
            at = match.end()
        kept += zip(text[at:], looks[at:])
        return text, kept, inside

    def slides(path):
        deck = Presentation(path)
        with zipfile.ZipFile(path) as package:
            texts = paragraphs_of(package)
            out = []
            for slide in deck.slides:
                part = str(slide.part.partname).lstrip("/")
                boxes = [(s.name, s.left, s.top, s.width, s.height) for s in slide.shapes]
                rels = related(package, part)
                out.append(
                    {
                        "boxes": boxes,
                        "chart": [r for kind, t in rels.values() if kind == "chart" for r in texts.get(t, []) if r],
                        "notes": [r for kind, t in rels.values() if kind == "notesSlide" for r in texts.get(t, []) if r],
                        "slide": [r for r in texts.get(part, []) if r],
                    }
                )
            master = [r for n, rs in sorted(texts.items()) if "Master" in n or "Layout" in n for r in rs if r]
        return out, master

    before, master_before = slides(ask["original"])
    after, master_after = slides(ask["file"])
    changed = []
    if len(before) != len(after):
        return {"changed": [f"{len(before)} slides became {len(after)}"]}

    def compare(where, was, now):
        if len(was) != len(now):
            changed.append(f"{where}: {len(was)} paragraphs became {len(now)}")
            return
        for one, two in zip(was, now):
            text, kept, inside = letters(one, old)
            now_text, now_kept, now_inside = letters(two, new)
            # Text still under the old name is scored elsewhere.
            if spots.search(now_text):
                continue
            if [c for c, _ in kept] != [c for c, _ in now_kept]:
                changed.append(f"{where}: “{text}” became “{now_text}”")
            elif kept != now_kept or inside != now_inside:
                changed.append(f"{where}: the look of “{now_text}” changed")

    for number, (was, now) in enumerate(zip(before, after), start=1):
        if was["boxes"] != now["boxes"]:
            changed.append(f"slide {number}: shapes moved, were added or removed")
        for where in ("slide", "notes", "chart"):
            compare(f"{where} {number}", was[where], now[where])
    compare("master", master_before, master_after)
    return {"changed": changed}


# ---- Excel -------------------------------------------------------------------


def recalculated(source, out):
    """`source` with every formula worked out by LibreOffice, or None.

    Results saved with the formulas are taken out first: LibreOffice trusts
    them, and what a stale one hides is the thing being asked.
    """
    if not ASK.get("soffice"):
        return None
    folder = Path(out)
    path = folder / "bare.xlsx"
    with zipfile.ZipFile(source) as before, zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as after:
        for item in before.infolist():
            data = before.read(item)
            if re.match(r"xl/worksheets/[^/]+\.xml$", item.filename):
                data = re.sub(rb"(<f\b[^>]*?(?:/>|>[^<]*</f>))\s*<v>[^<]*</v>", rb"\1", data)
            after.writestr(item.filename, data)
    subprocess.run(
        [
            ASK["soffice"], f"-env:UserInstallation=file://{folder}/profile", "--headless", "--norestore", "--nologo", "--nolockcheck",
            "--convert-to", "xlsx:Calc MS Excel 2007 XML", "--outdir", str(folder / "out"), str(path),
        ],
        capture_output=True, stdin=subprocess.DEVNULL, timeout=180,
    )
    made = folder / "out" / "bare.xlsx"
    return made if made.exists() else None


def cells_of(path, values):
    from openpyxl import load_workbook

    book = load_workbook(path, data_only=values)
    return {(s.title, c.coordinate): c.value for s in book.worksheets for row in s.iter_rows() for c in row if c.value is not None}


def numbers(cells):
    return {f"{s}!{c}": float(v) for (s, c), v in cells.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}


def sheet_features(path):
    """What each sheet holds that a library may drop: dropdowns in either
    place Excel keeps them, sparklines, and charts with their references."""
    dropdowns, sparklines, charts = [], [], []
    with zipfile.ZipFile(path) as package:
        rels = related(package, "xl/workbook.xml")
        for sheet in ET.fromstring(package.read("xl/workbook.xml")).iter(f"{S}sheet"):
            part = rels[sheet.get(f"{R}id")][1]
            if "worksheets" not in part:
                continue
            root = ET.fromstring(package.read(part))
            for rule in root.iter(f"{S}dataValidation"):
                if rule.get("type") == "list":
                    formula = rule.find(f"{S}formula1")
                    dropdowns.append({"cells": rule.get("sqref"), "choices": formula.text if formula is not None else "", "sheet": sheet.get("name")})
            for rule in root.iter(f"{X14}dataValidation"):
                if rule.get("type") == "list":
                    dropdowns.append({"cells": rule.findtext(f"{XM}sqref"), "choices": rule.findtext(f"{X14}formula1/{XM}f"), "sheet": sheet.get("name")})
            sparklines += [
                {"at": line.findtext(f"{XM}sqref"), "from": line.findtext(f"{XM}f"), "sheet": sheet.get("name")}
                for line in root.iter(f"{X14}sparkline")
            ]
            for kind, drawing in related(package, part).values():
                if kind != "drawing":
                    continue
                for held, target in related(package, drawing).values():
                    if held != "chart":
                        continue
                    chart = ET.fromstring(package.read(target))
                    title = chart.find(f"{C}chart/{C}title")
                    charts.append(
                        {
                            "kinds": [e.tag.split("}")[1] for e in chart.iter() if e.tag.startswith(C) and e.tag.endswith("Chart")],
                            "labeled": sorted({
                                kind
                                for labels in chart.iter(f"{C}dLbls")
                                if labels.find(f"{C}delete") is None
                                for kind in ("showLegendKey", "showSerName", "showCatName")
                                if (e := labels.find(f"{C}{kind}")) is None or e.get("val", "1") not in ("0", "false")
                            }),
                            "refs": [(e.text or "").replace("$", "").replace("'", "") for v in ("val", "yVal") for n in chart.iter(f"{C}{v}") for e in n.iter(f"{C}f")],
                            "sheet": sheet.get("name"),
                            "title": "".join(t.text or "" for t in title.iter(f"{A}t")) if title is not None else "",
                        }
                    )
    return {"charts": charts, "dropdowns": dropdowns, "sparklines": sparklines}


def read_xlsx(ask):
    from openpyxl import load_workbook

    path = ask["file"]
    written = cells_of(path, False)
    formulas = {f"{s}!{c}": str(v) for (s, c), v in written.items() if isinstance(v, str) and v.startswith("=")}
    saved = cells_of(path, True)
    facts = {
        **sheet_features(path),
        "computed": None,
        "errors": [],
        "formulas": formulas,
        "saved": numbers(saved),
        "typed": numbers(written),
    }
    with tempfile.TemporaryDirectory() as folder:
        made = recalculated(path, folder)
        if made:
            computed = cells_of(made, True)
            facts["computed"] = numbers(computed)
            facts["errors"] = [f"{s}!{c} {v}" for (s, c), v in computed.items() if isinstance(v, str) and re.match(r"#(REF|NAME|VALUE|DIV|N/A|NUM|NULL)", v)]
    if ask.get("original"):
        def look(book):
            out = {}
            for sheet in book.worksheets:
                for row in sheet.iter_rows():
                    for cell in row:
                        if cell.value is not None or cell.has_style:
                            out[f"{sheet.title}!{cell.coordinate}"] = (
                                cell.value, cell.number_format, cell.font.b, cell.font.color.rgb if cell.font.color else None,
                                cell.fill.fgColor.rgb, cell.border.top.style, cell.comment.text if cell.comment else None,
                            )
                for letter, dimension in sheet.column_dimensions.items():
                    out[f"{sheet.title} column {letter}"] = round(dimension.width, 1)
                out[f"{sheet.title} panes"] = sheet.freeze_panes
            return out

        was, now = look(load_workbook(ask["original"])), look(load_workbook(path))
        facts["changed"] = [key for key in was.keys() | now.keys() if was.get(key) != now.get(key)]
        facts["original"] = sheet_features(ask["original"])
    # What the workbook comes to with one typed number changed for another.
    try_out = ask.get("tryOut")
    if try_out and ask.get("soffice"):
        results = []
        for spot in [k for k, v in facts["typed"].items() if any(abs(v - f) < 1e-9 for f, _ in try_out)][:6]:
            sheet, cell = spot.rsplit("!", 1)
            book = load_workbook(path)
            to = next(t for f, t in try_out if abs(facts["typed"][spot] - f) < 1e-9)
            book[sheet][cell] = to
            with tempfile.TemporaryDirectory() as folder:
                changed = Path(folder) / "changed.xlsx"
                book.save(changed)
                made = recalculated(changed, folder)
                if made:
                    results.append({"cell": spot, "numbers": sorted(set(numbers(cells_of(made, True)).values()))})
        facts["triedOut"] = results
    return facts


# ---- PDF ---------------------------------------------------------------------


def read_pdf(ask):
    """A form's values, and how far each field's box differs from the blank
    form's once drawn: a value a viewer does not draw changes nothing."""
    import pypdf
    import pypdfium2 as pdfium

    fields = {
        name: str(field.get("/V") or "") for name, field in (pypdf.PdfReader(ask["file"]).get_fields() or {}).items()
    }

    def draw(path):
        pdf = pdfium.PdfDocument(path)
        pdf.init_forms()
        text = pdf[0].get_textpage().get_text_range()
        return len(pdf), pdf[0].render(scale=2, may_draw_forms=True).to_pil().convert("L"), text

    pages, now, text = draw(ask["file"])
    _, blank, _ = draw(ask["original"])
    ink = {}
    if now.size == blank.size:
        for note in pypdf.PdfReader(ask["original"]).pages[0]["/Annots"]:
            box = note.get_object()
            x0, y0, x1, y1 = (float(v) * 2 for v in box["/Rect"])
            area = (int(x0) + 3, int(now.height - y1) + 3, int(x1) - 3, int(now.height - y0) - 3)
            one, two = (image.crop(area).tobytes() for image in (now, blank))
            ink[str(box["/T"])] = sum(1 for a, b in zip(one, two) if abs(a - b) > 100)
    return {"fields": fields, "ink": ink, "pages": pages, "text": text}


def main():
    kind = ASK["kind"]
    try:
        if kind == "pdf":
            return read_pdf(ASK)
        problems = package_problems(ASK["file"])
        read = {"docx": lambda: read_docx(ASK["file"]), "pptx": lambda: read_pptx(ASK["file"]), "renamed": lambda: renamed(ASK), "xlsx": lambda: read_xlsx(ASK)}
        return {**read[kind](), "problems": problems}
    except Exception as error:  # A file nothing can open is a finding, not a crash.
        return {"unreadable": f"{type(error).__name__}: {error}"}


print(json.dumps(main(), default=str))
