import { describe, expect, it } from "vitest";

import {
  docxBytes,
  pptxBytes,
  xlsxBytes,
} from "../../test/helpers/office-bytes";
import { zipOf } from "../office/zip";
import { type OfficeJob, runOfficeJob } from "./read-office";

function read(
  bytes: Buffer,
  {
    limit,
    offset,
    room = 60_000,
    slides,
  }: Partial<OfficeJob["asked"]> & { slides?: [number, number] } = {},
) {
  const answer = runOfficeJob({
    asked: { limit, offset, room },
    bytes,
    filePath: "./a file",
    officeNote: "",
    slides: slides && {
      ranges: [{ first: slides[0], last: slides[1] }],
      typed: slides.join("-"),
    },
  });
  if (answer.state !== "read") {
    throw new Error(JSON.stringify(answer));
  }
  return answer;
}

const p = (text: string, properties = "") =>
  `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
const run = (text: string, properties = "") =>
  `<w:r><w:rPr>${properties}</w:rPr><w:t>${text}</w:t></w:r>`;
const box = (text: string) =>
  `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:wsp><wps:txbx><w:txbxContent>${p(text)}</w:txbxContent></wps:txbx></wps:wsp></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${p(`${text} again`)}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
const shape = (id: number, text: string, more = "", properties = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}" ${properties}/><p:cNvSpPr/><p:nvPr>${more}</p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const cell = (ref: string, value: number | string, more = "") =>
  typeof value === "number"
    ? `<c r="${ref}" ${more}><v>${value}</v></c>`
    : `<c r="${ref}" t="inlineStr" ${more}><is><t>${value}</t></is></c>`;

// What the agent reads is kept whole, so a change to it shows in review.
describe("a Word file", () => {
  it("has what was changed, crossed out, highlighted and commented on", () => {
    const { content, summary } = read(
      docxBytes(
        [
          p("Rules", '<w:pStyle w:val="H"/>'),
          `<w:p>${run("Bring ")}<w:del w:author="Ada">${"<w:r><w:delText>two</w:delText></w:r>"}</w:del><w:ins w:author="Ada">${run("th")}${run("ree")}</w:ins>${run(" cups")}<w:ins w:author="Ada"><w:del w:author="Bo"><w:r><w:delText> each</w:delText></w:r></w:del></w:ins></w:p>`,
          `<w:p><w:commentRangeStart w:id="4"/>${run("Late", "<w:strike/>")}${run("comers", "<w:strike/><w:b/>")}<w:commentRangeEnd w:id="4"/>${run(" wait", '<w:highlight w:val="yellow"/>')}${run("secret", "<w:vanish/>")}</w:p>`,
        ].join(""),
        {
          comments:
            '<w:comments><w:comment w:id="4" w:author="Cy"><w:p w14:paraId="A1"><w:r><w:t>Really?</w:t></w:r></w:p></w:comment><w:comment w:id="5" w:author="Di"><w:p><w:r><w:t>Nice</w:t></w:r></w:p></w:comment></w:comments>',
          commentsExtended:
            '<w15:commentsEx><w15:commentEx w15:paraId="A1" w15:done="1"/></w15:commentsEx>',
          styles:
            '<w:styles><w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 2"/></w:style></w:styles>',
        },
      ),
    );
    expect(summary).toMatchInlineSnapshot(
      `"Word file: \`./a file\`, its whole text. In the whole file: 2 tracked insertions, 1 tracked deletion, and 2 comments. No text boxes, footnotes, tables, charts or diagrams, or pictures."`,
    );
    expect(content).toMatchInlineSnapshot(`
      "## Rules
      Bring [deleted by Ada: two][inserted by Ada: three] cups[inserted by Ada, then deleted by Bo:  each]
      ~~Late**comers**~~ [comment on "Latecomers" by Cy, resolved: Really?][highlighted yellow:  wait][hidden text: secret]
      [comment with no place in the text, by Di: Nice]"
    `);
  });

  it("has its text boxes, headers, footnotes, tables and pictures", () => {
    const { content, summary } = read(
      docxBytes(
        [
          `<w:p>${run("Dear all,")}${box("NEW DATE: 3 May")}</w:p>`,
          `<w:p>${run("The hall")}<w:r><w:footnoteReference w:id="7"/></w:r>${run(" and yard")}<w:r><w:footnoteReference w:id="3"/></w:r></w:p>`,
          `<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${p("Who")}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:shd w:fill="FFFF00"/></w:tcPr>${p("Ada")}</w:tc><w:tc>${p("a|b")}${p("c")}</w:tc></w:tr></w:tbl>`,
          `<w:p><w:r><w:drawing><wp:docPr descr="A map"/><a:blip r:embed="pic"/></w:drawing></w:r></w:p>`,
          `<w:p><w:r><w:drawing><wps:wsp/></w:drawing></w:r></w:p>`,
          `<w:p><w:hyperlink r:id="link">${run("Sign up")}</w:hyperlink></w:p>`,
        ].join(""),
        {
          footer1: `<w:ftr>${p("Page 1")}</w:ftr>`,
          footnotes: `<w:footnotes><w:footnote w:type="separator" w:id="0">${p("-")}</w:footnote><w:footnote w:id="3">${p("Locked at 9")}</w:footnote><w:footnote w:id="7">${p("Seats 40")}</w:footnote></w:footnotes>`,
          header1: `<w:hdr>${p("DRAFT")}</w:hdr>`,
          header2: `<w:hdr>${p("DRAFT")}</w:hdr>`,
        },
        {
          link: ["hyperlink", "https://example.com/join"],
          pic: ["image", "word/media/map.png"],
        },
      ),
    );
    expect(summary).toMatchInlineSnapshot(
      `"Word file: \`./a file\`, its whole text. In the whole file: 1 text box, 2 footnotes, 1 table, and 1 picture. No tracked insertions, tracked deletions, comments, or charts or diagrams. Not in this text: what 1 picture shows and 1 drawn line or shape. To look at the picture, run \`unzip -o './a file' 'word/media/*' -d pictures\` in your work folder and read \`./pictures/word/media/image1.png\`. To see it all drawn, run \`office render './a file' --out drawn\` there and read \`./drawn/a file-pages/page-1.png\` and on."`,
    );
    expect(content).toMatchInlineSnapshot(`
      "[page header: DRAFT]
      Dear all,
      [text box: NEW DATE: 3 May]
      The hall[^1] and yard[^2]
      | Who | (merged) |
      | --- | --- |
      | [shaded #FFFF00: Ada] | a\\|b / c |
      [picture word/media/map.png: A map]
      Sign up (https://example.com/join)
      [^1]: Seats 40
      [^2]: Locked at 9
      [page footer: Page 1]"
    `);
  });

  it("numbers clauses as Word shows them", () => {
    const level = (at: number, format: string, text: string, more = "") =>
      `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
    const at = (list: number, depth: number) =>
      `<w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="${list}"/></w:numPr>`;
    const { content } = read(
      docxBytes(
        [
          p("Fees", '<w:pStyle w:val="Clause"/>'),
          p("Monthly", at(1, 1)),
          p("In cash", at(1, 2)),
          p("By card", at(1, 2)),
          p("Yearly", at(1, 1)),
          p("In cash", at(1, 2)),
          p("Term", '<w:pStyle w:val="Clause"/>'),
          p("Restarted", at(2, 0)),
          p("Loose", at(3, 0)),
          p("Unknown way of counting", at(4, 0)),
          p(
            "Not in a list",
            '<w:pStyle w:val="Clause"/><w:numPr><w:numId w:val="0"/></w:numPr>',
          ),
        ].join(""),
        {
          numbering: `<w:numbering><w:abstractNum w:abstractNumId="9">${level(0, "decimal", "%1.")}${level(1, "decimal", "%1.%2")}${level(2, "lowerLetter", "(%3)")}</w:abstractNum><w:abstractNum w:abstractNumId="8">${level(0, "bullet", "•")}</w:abstractNum><w:abstractNum w:abstractNumId="7">${level(0, "hebrew1", "%1")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="9"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="9"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num><w:num w:numId="3"><w:abstractNumId w:val="8"/></w:num><w:num w:numId="4"><w:abstractNumId w:val="7"/></w:num></w:numbering>`,
          styles: `<w:styles><w:style w:type="paragraph" w:styleId="Clause"><w:name w:val="Clause"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style></w:styles>`,
        },
      ),
    );
    expect(content).toMatchInlineSnapshot(`
      "1. Fees
        1.1 Monthly
          (a) In cash
          (b) By card
        1.2 Yearly
          (a) In cash
      2. Term
      1. Restarted
      - Loose
      - Unknown way of counting
      Not in a list"
    `);
  });

  it("has a word with how it is read above it", () => {
    const { content } = read(
      docxBytes(
        `<w:p>${run("To ")}<w:r><w:ruby><w:rt>${run("とうきょう")}</w:rt><w:rubyBase>${run("東京")}</w:rubyBase></w:ruby></w:r></w:p>`,
      ),
    );
    expect(content).toBe("To 東京(とうきょう)");
  });

  it("keeps the shape of an equation, a ticked box and words right to left", () => {
    const { content } = read(
      docxBytes(
        [
          "<w:p><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></w:p>",
          `<w:p><w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox><w:default w:val="0"/><w:checked/></w:checkBox></w:ffData></w:fldChar></w:r>${run("Paid")}</w:p>`,
          `<w:p><w:pPr><w:bidi/></w:pPr>${run("الاجتماع ", "<w:rtl/>")}${run("12", "<w:rtl/>")}${run(" مايو", "<w:rtl/>")}</w:p>`,
        ].join(""),
      ),
    );
    expect(content).toMatchInlineSnapshot(`
      "(a)/(b)
      [x] Paid
      الاجتماع 12 مايو"
    `);
  });

  it("says what is left out of a long one, and reads on from there", () => {
    const bytes = docxBytes(
      Array.from({ length: 30 }, (_, i) =>
        i % 10 === 0
          ? p(`Part ${i / 10 + 1}`, '<w:pStyle w:val="H"/>')
          : p(`Line ${i + 1} ${"x".repeat(40)}`),
      ).join(""),
      {
        styles:
          '<w:styles><w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 1"/></w:style></w:styles>',
      },
    );
    const start = read(bytes, { room: 700 });
    expect(start.isCut).toBe(true);
    expect(start.summary).toMatchInlineSnapshot(
      `"Word file: \`./a file\`, lines 1-16 of 30. In the whole file there are no tracked insertions, tracked deletions, comments, text boxes, footnotes, tables, charts or diagrams, or pictures. Don't take what is not here as read: go on with \`offset\`, or search the whole of it in \`python\` (python-docx)."`,
    );
    expect(start.content.split("\n").at(-1)).toMatchInlineSnapshot(
      `"[Lines 17-30 are not here. To read on, pass \`offset\` 17. Headings there: Part 3 (line 21).]"`,
    );
    const on = read(bytes, { limit: 2, offset: 15 });
    expect(on.content).toMatchInlineSnapshot(`
      "[Lines 1-14 are not here.]
      Line 15 xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
      Line 16 xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
      [Lines 17-30 are not here. To read on, pass \`offset\` 17. Headings there: Part 3 (line 21).]"
    `);
  });

  it("cuts a paragraph longer than the room and still gets past it", () => {
    const bytes = docxBytes(p("y".repeat(5000)) + p("After"));
    expect(read(bytes, { room: 60 }).content).toMatchInlineSnapshot(`
      "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy [Line 1 is 5,000 characters, cut here to its start: use \`python\` for the rest.]
      [Line 2 is not here. To read on, pass \`offset\` 2.]"
    `);
    expect(read(bytes, { offset: 2, room: 60 }).content).toContain("After");
  });
});

describe("a PowerPoint file", () => {
  const chart = `<c:chartSpace><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Visits</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>2025</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>May</c:v></c:pt><c:pt idx="1"><c:v>June</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>12</c:v></c:pt><c:pt idx="1"><c:v>40</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`;
  const deck = pptxBytes(
    [
      {
        links: {
          com: ["comments", "ppt/comments/comment1.xml"],
          lay: ["slideLayout", "ppt/slideLayouts/l1.xml"],
          notes: ["notesSlide", "ppt/notesSlides/n1.xml"],
          chart: ["chart", "ppt/charts/chart1.xml"],
        },
        shapes: [
          shape(2, "Fees", '<p:ph type="title"/>'),
          '<p:graphicFrame><a:graphic><c:chart r:id="chart"/></a:graphic></p:graphicFrame>',
          shape(3, "Old price", "", 'hidden="1"'),
          `<p:sp><p:nvSpPr><p:cNvPr id="4" name="n"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="1200" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>Parked</a:t></a:r></a:p></p:txBody></p:sp>`,
        ].join(""),
      },
      {
        attributes: 'show="0"',
        links: {
          dgm: ["diagramData", "ppt/diagrams/data1.xml"],
          pic: ["image", "ppt/media/i.png"],
        },
        shapes: [
          shape(2, "Ada"),
          shape(3, "Bo"),
          '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="5" name="c"/><p:cNvCxnSpPr><a:stCxn id="2"/><a:endCxn id="3"/></p:cNvCxnSpPr></p:nvCxnSpPr></p:cxnSp>',
          '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="6" name="c"/><p:cNvCxnSpPr/></p:nvCxnSpPr></p:cxnSp>',
          '<p:graphicFrame><a:graphic><dgm:relIds r:dm="dgm"/></a:graphic></p:graphicFrame>',
          '<p:pic><p:nvPicPr><p:cNvPr id="7" name="Pic" descr="A boat"/></p:nvPicPr><p:blipFill><a:blip r:embed="pic"/></p:blipFill></p:pic>',
        ].join(""),
      },
      shape(2, "Last"),
    ],
    {
      "ppt/charts/chart1.xml": chart,
      "ppt/commentAuthors.xml":
        '<p:cmAuthorLst><p:cmAuthor id="0" name="Cy"/></p:cmAuthorLst>',
      "ppt/comments/comment1.xml":
        '<p:cmLst><p:cm authorId="0"><p:text>Too low?</p:text></p:cm></p:cmLst>',
      "ppt/diagrams/data1.xml":
        '<dgm:dataModel><dgm:ptLst><dgm:pt modelId="0" type="doc"/><dgm:pt modelId="1"><dgm:t><a:p><a:r><a:t>Chair</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="2"><dgm:t><a:p><a:r><a:t>Clerk</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst><dgm:cxnLst><dgm:cxn modelId="8" srcId="1" destId="2" srcOrd="0"/><dgm:cxn modelId="9" srcId="0" destId="1" srcOrd="0"/></dgm:cxnLst></dgm:dataModel>',
      "ppt/notesSlides/n1.xml": `<p:notes><p:cSld><p:spTree>${shape(2, "Say it slowly", '<p:ph type="body"/>')}${shape(3, "1", '<p:ph type="sldNum"/>')}</p:spTree></p:cSld></p:notes>`,
      "ppt/slideLayouts/l1.xml": `<p:sldLayout><p:cSld><p:spTree>${shape(2, "Click to add", '<p:ph type="title"/>')}${shape(3, "Confidential")}</p:spTree></p:cSld></p:sldLayout>`,
    },
    {
      "ppt/presentation.xml": {
        who: ["commentAuthors", "ppt/commentAuthors.xml"],
      },
    },
  );

  it("has each slide's words, figures, notes and comments, and what is hidden", () => {
    const { content, summary } = read(deck);
    expect(summary).toMatchInlineSnapshot(
      `"PowerPoint file: \`./a file\`, all 3 slides. In the whole file: 1 slide with speaker notes (1), 1 hidden slide (2), 1 comment, 2 charts or diagrams, and 1 picture. No tables. Not in this text: what 1 picture shows and the lines between shapes on slide 2. To look at the picture, run \`unzip -o './a file' 'ppt/media/*' -d pictures\` in your work folder and read \`./pictures/ppt/media/image1.png\`. To see it all drawn, run \`office render './a file' --out drawn\` there and read \`./drawn/a file-pages/page-1.png\` and on. Hidden slides are not drawn, so its pages are numbered without them."`,
    );
    expect(content).toMatchInlineSnapshot(`
      "--- Slide 1 ---
      # Fees
      [bar chart "Visits", its figures:]
      |  | 2025 |
      | --- | --- |
      | May | 12 |
      | June | 40 |
      [hidden from view: Old price]
      [off the edge of the slide: Parked]
      [comment by Cy: Too low?]
      [speaker notes: Say it slowly]
      --- Slide 2, hidden when presenting ---
      Ada
      Bo
      [diagram, as an outline:]
      - Chair
        - Clerk
      [picture ppt/media/i.png: A boat]
      [lines join: "Ada" to "Bo"]
      [a line or arrow whose ends are not tied to anything in the file: only the drawn slide shows what they join]
      --- Slide 3 ---
      Last
      [shown on slide 1 from its layout: Confidential]"
    `);
  });

  it("reads the slides asked for alone", () => {
    const { content, summary } = read(deck, { slides: [3, 9] });
    expect(summary).toContain("slide 3 of 3");
    expect(content).toMatchInlineSnapshot(`
      "--- Slide 3 ---
      Last
      [shown on slide 1 from its layout: Confidential]"
    `);
  });

  it("names the page a slide is drawn on, which hidden slides before it do not count in", () => {
    const line =
      '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="6" name="c"/><p:cNvCxnSpPr/></p:nvCxnSpPr></p:cxnSp>';
    expect(
      read(
        pptxBytes([
          shape(2, "One"),
          { attributes: 'show="0"', shapes: shape(2, "Two") },
          line,
        ]),
      ).summary,
    ).toMatch(
      /--pages 2 --out drawn` there and read `[^`]+page-2\.png`\. Hidden/,
    );
  });

  it("leaves whole slides out where there is no room, and says which", () => {
    const long = pptxBytes(
      Array.from({ length: 6 }, (_, i) => shape(2, `${i} ${"z".repeat(100)}`)),
    );
    const { content, isCut, summary } = read(long, { room: 420 });
    expect(isCut).toBe(true);
    expect(summary).toContain("slides 1-3 of 6");
    expect(content.split("\n").at(-1)).toMatchInlineSnapshot(
      `"[Not here: slides 4-6. To read on, pass \`offset\` 7, or \`pages\` with the slides you want.]"`,
    );
    expect(read(long, { offset: 7 }).content).toMatch(/^--- Slide 4 ---/);
  });

  it("shows the other slides where one is damaged", () => {
    const { content, summary } = read(
      pptxBytes(
        [{ links: {}, shapes: shape(2, "Fine") }],
        {},
        {
          "ppt/presentation.xml": { s1: ["slide", "ppt/slides/gone.xml"] },
        },
      ),
    );
    expect({ content, summary }).toMatchInlineSnapshot(`
      {
        "content": "--- Slide 1 ---
      [This slide could not be read.]",
        "summary": "PowerPoint file: \`./a file\`, its one slide. In the whole file there are no slides with speaker notes, hidden slides, comments, tables, charts or diagrams, or pictures. Could not be read, so not here: slide 1.",
      }
    `);
  });
});

describe("an Excel file", () => {
  const styles = `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts><font/><font><strike/></font><font><color rgb="FFFF0000"/></font></fonts><fills><fill/><fill/><fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/></patternFill></fill></fills><cellXfs><xf/><xf numFmtId="170"/><xf numFmtId="14"/><xf fillId="2"/><xf fontId="1"/><xf fontId="2"/></cellXfs></styleSheet>`;

  it("has values as shown, formulas, colors, merges, comments and what is hidden", () => {
    const { content, summary } = read(
      xlsxBytes(
        [
          {
            after:
              '<mergeCells><mergeCell ref="A7:C7"/></mergeCells><conditionalFormatting sqref="C2:C5"/><hyperlinks><hyperlink ref="A2" r:id="web"/></hyperlinks>',
            before: '<cols><col min="5" max="5" hidden="1"/></cols>',
            links: {
              com: ["comments", "xl/comments1.xml"],
              draw: ["drawing", "xl/drawings/drawing1.xml"],
              web: ["hyperlink", "https://example.com/oak"],
            },
            name: "Costs",
            rows: [
              '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><r><t>To</t></r><r><t>tal</t></r></is></c></row>',
              `<row r="2">${cell("A2", "Oak")}${cell("B2", 1234.5, 's="1"')}<c r="C2" s="1"><f>B2*2</f><v>2469</v></c></row>`,
              `<row r="3" hidden="1">${cell("A3", "Pine", 's="3"')}${cell("B3", 46000, 's="2"')}<c r="C3"><f>B3*2</f><v></v></c></row>`,
              `<row r="4">${cell("A4", "Elm", 's="4"')}<c r="B4" s="3"/><c r="C4" t="e"><f>B4/0</f><v>#DIV/0!</v></c></row>`,
              `<row r="5"><c r="A5" t="b"><v>1</v></c>${cell("C5", 9, 's="5"')}${cell("E5", "aside")}</row>`,
              '<row r="6"><c r="A6" s="0"/></row>',
              `<row r="7">${cell("A7", "a|b&#10;c")}</row>`,
            ].join(""),
          },
          {
            attributes: 'state="veryHidden"',
            name: "Old",
            rows: `<row r="1">${cell("A1", 1)}</row>`,
          },
          { name: "Blank", rows: "" },
        ],
        {
          parts: {
            "xl/comments1.xml":
              '<comments><authors><author>Hal</author></authors><commentList><comment ref="B2" authorId="0"><text><r><t>Ask </t></r><r><t>Lorna</t></r></text></comment></commentList></comments>',
            "xl/drawings/drawing1.xml":
              "<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>5</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:sp><xdr:txBody><a:p><a:r><a:t>Check with the yard</a:t></a:r></a:p></xdr:txBody></xdr:sp></xdr:twoCellAnchor></xdr:wsDr>",
          },
          strings: ["Item", "Each"],
          styles,
        },
      ),
    );
    expect(summary).toMatchInlineSnapshot(
      `"Excel file: \`./a file\`, all of its 3 sheets. In the whole file: 3 formulas, 1 comment, 1 hidden sheet ("Old"), 1 hidden row, 1 hidden column, and 1 cell with an error. No charts or pictures. Values are as the sheet shows them, rounded where it rounds. To change a cell, load the \`spreadsheet\` skill first: the formulas keep their old results until \`office recalc\` works them out again. 1 formula has no saved result and shows as "(not calculated)": for the results, run \`office recalc\` on a copy and read that."`,
    );
    expect(content).toMatchInlineSnapshot(`
      "--- Sheet "Costs", rows 1-7, columns A:E ---
      | | A | B | C | E |
      | 1 | Item | Each | Total |
      | 2 | Oak | $1,234.50 | $2,469.00 |
      | 3 (hidden) | Pine | 12/9/2025 | (not calculated) |
      | 4 | Elm |  | #DIV/0! |
      | 5 | TRUE |  | 9 | aside |
      | 7 | a\\|b / c |
      Formulas (every other cell is typed in):
      - C2:C3: =B2*2, filled the same way
      - C4: =B4/0
      Errors:
      - #DIV/0!: C4
      Cell colors:
      - #ffc7ce: A3, B4
      Text colors:
      - #ff0000: C5
      Struck through: A4
      Hidden rows: 3
      Hidden columns: E
      Merged: A7:C7
      Colored by a rule when shown, which is not worked out here: C2:C5
      Links:
      - A2: https://example.com/oak
      Comments:
      - B2, Hal: Ask Lorna
      At F2: [text box: Check with the yard]
      --- Sheet "Old" (hidden), row 1, column A ---
      | | A |
      | 1 | 1 |
      --- Sheet "Blank", no cells with anything in them ---"
    `);
  });

  const rows = (count: number) =>
    Array.from(
      { length: count },
      (_, i) =>
        `<row r="${i + 1}">${cell(`A${i + 1}`, i === 0 ? "Name" : `n${i}`)}<c r="B${i + 1}"><f>A${i + 1}*2</f><v>${i}</v></c></row>`,
    ).join("");
  const long = xlsxBytes([
    { name: "Long", rows: rows(400) },
    { name: "Short", rows: rows(2) },
    { name: "Longer", rows: rows(900) },
  ]);

  it("shows the start of each long sheet and the whole of a short one, and says so", () => {
    const { content, isCut, summary } = read(long, { room: 900 });
    expect(isCut).toBe(true);
    expect(summary).toMatchInlineSnapshot(
      `"Excel file: \`./a file\`, too long to show whole: 30 of its 1,302 rows are below, from the start of each sheet. Rows are missing below, so take no total, count, or "it isn't there" from this: work those out over the whole file in \`python\` (pandas, or openpyxl for formulas and colors). In the whole file: 1,302 formulas. No comments, hidden sheets, hidden rows, hidden columns, cells with an error, charts, or pictures. Values are as the sheet shows them, rounded where it rounds. To change a cell, load the \`spreadsheet\` skill first: the formulas keep their old results until \`office recalc\` works them out again."`,
    );
    expect(content).toMatchInlineSnapshot(`
      "--- Sheet "Long", rows 1-400, columns A:B ---
      | | A | B |
      | 1 | Name | 0 |
      | 2 | n1 | 1 |
      | 3 | n2 | 2 |
      | 4 | n3 | 3 |
      | 5 | n4 | 4 |
      | 6 | n5 | 5 |
      | 7 | n6 | 6 |
      | 8 | n7 | 7 |
      | 9 | n8 | 8 |
      | 10 | n9 | 9 |
      | 11 | n10 | 10 |
      | 12 | n11 | 11 |
      | 13 | n12 | 12 |
      | 14 | n13 | 13 |
      [Not here: rows 15-400 of "Long". To read on, pass \`offset\` 17.]
      Formulas (every other cell is typed in):
      - B1:B400: =A1*2, filled the same way
      --- Sheet "Short", rows 1-2, columns A:B ---
      | | A | B |
      | 1 | Name | 0 |
      | 2 | n1 | 1 |
      Formulas (every other cell is typed in):
      - B1:B2: =A1*2, filled the same way
      --- Sheet "Longer", rows 1-900, columns A:B ---
      | | A | B |
      | 1 | Name | 0 |
      | 2 | n1 | 1 |
      | 3 | n2 | 2 |
      | 4 | n3 | 3 |
      | 5 | n4 | 4 |
      | 6 | n5 | 5 |
      | 7 | n6 | 6 |
      | 8 | n7 | 7 |
      | 9 | n8 | 8 |
      | 10 | n9 | 9 |
      | 11 | n10 | 10 |
      | 12 | n11 | 11 |
      | 13 | n12 | 12 |
      | 14 | n13 | 13 |
      [Not here: rows 15-900 of "Longer". To read on, pass \`offset\` 427.]
      Formulas (every other cell is typed in):
      - B1:B900: =A1*2, filled the same way"
    `);
  });

  it("shows a little of the first sheets where there is no room for all", () => {
    const { content } = read(
      xlsxBytes(
        Array.from({ length: 40 }, (_, i) => ({
          name: `S${i}`,
          rows: rows(30),
        })),
      ),
      { room: 1500 },
    );
    expect(content.match(/^--- Sheet "S\d+"/gm)).toHaveLength(5);
    expect(content).toContain("| 3 | n2 | 2 |");
    expect(content).toMatch(/pass `offset` \d+\.\]$/);
  });

  it("reads on from a line, under the sheet's own columns", () => {
    const { content } = read(long, { limit: 3, offset: 300 });
    expect(content).toMatchInlineSnapshot(`
      "--- Sheet "Long", rows 1-400, columns A:B ---
      | | A | B |
      | 1 | Name | 0 |
      [Not here: rows 2-297 of "Long".]
      | 298 | n297 | 297 |
      | 299 | n298 | 298 |
      | 300 | n299 | 299 |
      [Not here: rows 301-400 of "Long", notes on the cells of "Long", sheets "Short", "Longer". To read on, pass \`offset\` 303.]"
    `);
  });

  it("reaches every line by going on from each cut", () => {
    const seen = new Set<string>();
    let offset: number | undefined = 1;
    for (let reads = 0; offset !== undefined && reads < 100; reads++) {
      const { content } = read(long, { offset, room: 4000 });
      for (const line of content.split("\n")) {
        seen.add(line);
      }
      const next = /pass `offset` (\d+)\.\]$/.exec(content)?.[1];
      offset = next === undefined ? undefined : Number(next);
    }
    expect([...seen].filter((line) => /^\| \d+ \|/.test(line))).toHaveLength(
      // The second sheet's rows read the same as the first's.
      900,
    );
  });

  it("names only the columns in use, however far apart they are", () => {
    const { content } = read(
      xlsxBytes([
        {
          name: "Wide",
          rows: `<row r="1">${cell("A1", 1)}${cell("XFD1", 2)}</row><row r="1048576">${cell("A1048576", 3)}</row>`,
        },
      ]),
    );
    expect(content).toMatchInlineSnapshot(`
      "--- Sheet "Wide", rows 1-1048576, columns A:XFD ---
      | | A | XFD |
      | 1 | 1 | 2 |
      | 1048576 | 3 |"
    `);
  });

  it("writes a formula shared by a column once, and one with a sheet's name in it apart", () => {
    const { content } = read(
      xlsxBytes([
        {
          name: "S",
          rows: [
            '<row r="1"><c r="A1"><f t="shared" si="0" ref="A1:A3">B1+$C$1</f><v>1</v></c><c r="D1"><f>\'Q1\'!A1</f><v>1</v></c></row>',
            '<row r="2"><c r="A2"><f t="shared" si="0"/><v>1</v></c><c r="D2"><f>\'Q2\'!A2</f><v>1</v></c></row>',
            '<row r="3"><c r="A3"><f t="shared" si="0"/><v>1</v></c><c r="F3"><f t="array" ref="F3:G4">B1:C2</f><v>1</v></c></row>',
          ].join(""),
        },
      ]),
    );
    expect(content.slice(content.indexOf("Formulas"))).toMatchInlineSnapshot(`
      "Formulas (every other cell is typed in):
      - A1:A3: =B1+$C$1, filled the same way
      - D1: ='Q1'!A1
      - D2: ='Q2'!A2
      - F3:G4: =B1:C2, filled the same way"
    `);
  });
});

describe("a file that is not what it should be", () => {
  const job = (bytes: Buffer) =>
    runOfficeJob({
      asked: { limit: undefined, offset: undefined, room: 1000 },
      bytes,
      filePath: "a",
      officeNote: "",
      slides: undefined,
    });
  const compound = (stream: string) =>
    Buffer.concat([
      Buffer.from("d0cf11e0a1b11ae1", "hex"),
      Buffer.from(stream, "utf16le"),
    ]);

  it.each([
    ["a locked one", compound("EncryptedPackage"), { state: "locked" }],
    ["an old .doc", compound("WordDocument"), { kind: "word", state: "older" }],
    [
      "an OpenDocument sheet",
      zipOf(
        new Map([
          ["mimetype", "application/vnd.oasis.opendocument.spreadsheet"],
          ["content.xml", "<x/>"],
        ]),
      ),
      { kind: "excel", state: "older" },
    ],
    ["another ZIP", zipOf(new Map([["a.txt", "a"]])), { state: "not-office" }],
  ])("tells %s", (_, bytes, answer) => {
    expect(job(bytes)).toEqual(answer);
  });

  it("goes by what it holds, not by its name", () => {
    expect(read(xlsxBytes([{ name: "S", rows: "" }])).summary).toMatch(
      /^Excel file/,
    );
  });

  it("throws for one cut short", () => {
    const whole = docxBytes(p("Hello"));
    expect(() => job(whole.subarray(0, whole.length - 40))).toThrow(
      "not a ZIP file",
    );
  });

  it("expands no entity a file declares", () => {
    const bytes = zipOf(
      new Map([
        [
          "word/document.xml",
          '<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><w:document><w:body><w:p><w:r><w:t>&b; &amp; &#233;</w:t></w:r></w:p></w:body></w:document>',
        ],
      ]),
    );
    expect(read(bytes).content).toBe("&b; & é");
  });

  it("names a sheet too large to unpack, and shows the others", () => {
    const bytes = xlsxBytes([
      { name: "Bomb", rows: `<row r="1">${cell("A1", 1)}</row>` },
      { name: "Fine", rows: `<row r="1">${cell("A1", 2)}</row>` },
    ]);
    // The size its directory gives for the sheet, as a file that unpacks to gigabytes has.
    const at = bytes.lastIndexOf("xl/worksheets/sheet1.xml") - 46;
    bytes.writeUInt32LE(2 ** 31, at + 24);
    const { content, summary } = read(bytes);
    expect(summary).toContain('Could not be read, so not here: sheet "Bomb".');
    expect(content).toMatchInlineSnapshot(`
      "--- Sheet "Bomb", not read ---
      [This sheet could not be read: ZIP part xl/worksheets/sheet1.xml is too large to read. Try \`python\` with openpyxl.]
      --- Sheet "Fine", row 1, column A ---
      | | A |
      | 1 | 2 |"
    `);
  });
});
