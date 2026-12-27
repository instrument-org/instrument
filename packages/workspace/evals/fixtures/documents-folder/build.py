# /// script
# requires-python = ">=3.12"
# dependencies = ["python-docx", "openpyxl", "python-pptx", "reportlab", "pillow"]
# ///
"""A property office's folder: Word, Excel, PowerPoint, PDF, scans, plain text. Same bytes of text every run."""
import random, sys, pathlib, json, csv, io
from docx import Document
from openpyxl import Workbook
from openpyxl.comments import Comment
from pptx import Presentation
from pptx.util import Inches
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from PIL import Image, ImageDraw
R=random.Random(7); out=pathlib.Path(sys.argv[1]); N=int(sys.argv[2]) if len(sys.argv)>2 else 300
W="tenant lease unit building repair invoice notice deposit renewal inspection plumbing roof boiler parking elevator hallway paint contractor schedule budget meeting owner request approval estimate permit window heating garden storage key access quarterly monthly annual summary review vendor account balance payment".split()
S="Alder Birch Cedar Dogwood Elm Fir Hazel Juniper Larch Maple".split()
def sent(): return (" ".join(R.choice(W) for _ in range(R.randint(8,18)))).capitalize()+"."
def para(n=5): return " ".join(sent() for _ in range(n))
truth={"asbestos":[], "Harlow Mechanical":[]}
F=["Leases","Invoices","Board","Repairs/2025","Repairs/2026","Inspections","Correspondence"]
for f in F: (out/f).mkdir(parents=True,exist_ok=True)
def docx(p,x):
    d=Document(); d.add_heading(p.stem,0)
    for i in range(R.randint(8,40)): d.add_paragraph(para())
    t=d.add_table(rows=6,cols=3)
    for r in t.rows:
        for c in r.cells: c.text=R.choice(W)
    if x: t.rows[4].cells[1].text=x
    d.save(p)
def xlsx(p,x):
    w=Workbook(); s=w.active; s.title="Items"; s.append(["Unit","Vendor","Work","Cost"]); n=R.randint(50,1500)
    for i in range(n): s.append([f"{R.choice(S)} {R.randint(1,40)}",f"{R.choice(S)} {R.choice(W)}",sent(),R.randint(40,9000)])
    s2=w.create_sheet("Notes"); s2["A1"]=para(2)
    if x: s2["B9"]=x if R.random()<.5 else "see note"; s2["B9"].comment=Comment(x,"office")
    if x: s2.sheet_state="hidden"
    w.save(p)
def pptx(p,x):
    d=Presentation()
    for i in range(R.randint(6,25)):
        s=d.slides.add_slide(d.slide_layouts[1]); s.shapes.title.text=sent()[:40]; s.placeholders[1].text=para(2)
        if x and i==4: s.notes_slide.notes_text_frame.text=para(1)+" "+x
    d.save(p)
def pdf(p,x):
    c=canvas.Canvas(str(p),pagesize=letter,invariant=1); n=R.randint(2,30); at=R.randrange(n)
    for i in range(n):
        y=740
        for _ in range(40):
            c.drawString(60,y,sent()[:95]); y-=16
        if x and i==at: c.drawString(60,60,f"Contractor note: {x} at the site.")
        c.showPage()
    c.save()
def scan(p,x):
    im=Image.new("L",(1275,1650),255); d=ImageDraw.Draw(im); y=100
    for _ in range(35): d.text((100,y),sent()[:90],fill=0,font_size=24); y+=40
    im.save(p,"PDF",resolution=150)
kinds=[(docx,"docx",.32),(xlsx,"xlsx",.22),(pdf,"pdf",.32),(pptx,"pptx",.1),(scan,"pdf",.04)]
hits=set(R.sample(range(N),24)); hl=sorted(hits)
for i in range(N):
    r=R.random(); 
    for fn,ext,sh in kinds:
        if r<sh: break
        r-=sh
    folder=R.choice(F); p=out/folder/f"{R.choice(S)} {R.choice(W)} {i:04d}{' scan' if fn is scan else ''}.{ext}"
    x=None
    if i in hits and fn is not scan:
        key="asbestos" if hl.index(i)%2 else "Harlow Mechanical"; x="asbestos survey required" if key=="asbestos" else "Harlow Mechanical"
        truth[key].append(str(p.relative_to(out)))
    fn(p,x)
for i in range(12): (out/"Correspondence"/f"note {i}.md").write_text(para(6)+("\n\nasbestos ruled out here" if i==3 else ""))
truth["asbestos"].append("Correspondence/note 3.md")
(out.parent/(out.name+"-truth.json")).write_text(json.dumps(truth,indent=1))
