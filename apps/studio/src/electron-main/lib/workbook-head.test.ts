import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { crc32, createInflateRaw, deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { collect, readWorkbookHead } from "./workbook-head";

/** A ZIP of `parts`, each deflated. */
function zipOf(parts: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, compressed);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/**
 * A workbook whose first sheet is hidden, so what shows is the second, unless
 * `activeTab` names the third, a Summary, as the sheet it opens on.
 */
function workbook(
  sheet: string,
  sharedStrings: string[],
  { activeTab }: { activeTab?: number } = {},
) {
  return zipOf({
    "_rels/.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>
      <Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${REL}/worksheet" Target="/xl/worksheets/sheet2.xml"/>
      <Relationship Id="rId3" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>
      <Relationship Id="rId4" Type="${REL}/styles" Target="styles.xml"/>
      <Relationship Id="rId5" Type="${REL}/worksheet" Target="worksheets/sheet3.xml"/>
    </Relationships>`,
    "xl/sharedStrings.xml": `<sst ${NS}>${sharedStrings.map((text) => `<si><t>${text}</t></si>`).join("")}</sst>`,
    "xl/styles.xml": `<styleSheet ${NS}>
      <numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts>
      <fonts><font><sz val="11"/></font><font><b/><color rgb="FFFFFFFF"/></font></fonts>
      <fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2F5597"/></patternFill></fill></fills>
      <cellXfs>
        <xf numFmtId="0" fontId="0" fillId="0"/>
        <xf numFmtId="0" fontId="1" fillId="2"/>
        <xf numFmtId="164" fontId="0" fillId="0"/>
        <xf numFmtId="9" fontId="0" fillId="0"/>
        <xf numFmtId="14" fontId="0" fillId="0"/>
      </cellXfs>
    </styleSheet>`,
    "xl/workbook.xml": `<workbook ${NS}>${activeTab === undefined ? "" : `<bookViews><workbookView activeTab="${activeTab}"/></bookViews>`}<sheets>
      <sheet name="Notes" sheetId="1" state="hidden" r:id="rId1"/>
      <sheet name="Budget" sheetId="2" r:id="rId2"/>
      <sheet name="Summary" sheetId="3" r:id="rId5"/>
    </sheets></workbook>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hidden sheet</t></is></c></row></sheetData></worksheet>`,
    "xl/worksheets/sheet2.xml": `<worksheet ${NS}>${sheet}</worksheet>`,
    "xl/worksheets/sheet3.xml": `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>summary sheet</t></is></c></row></sheetData></worksheet>`,
  });
}

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "workbook-head-"));
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

async function headOf(bytes: Buffer) {
  const file = path.join(root, "book.xlsx");
  await fs.writeFile(file, bytes);
  const { rows } = await readWorkbookHead(file, { columns: 12, rows: 41 });
  return rows.map((row) =>
    row
      .map(
        (cell) =>
          `${cell.text}${cell.bold ? " bold" : ""}${cell.fill ? ` on ${cell.fill}` : ""}${cell.color ? ` in ${cell.color}` : ""}`,
      )
      .join(" | "),
  );
}

describe("readWorkbookHead", () => {
  it("reads the first visible sheet as it shows, from its first filled row and column, past hidden rows and columns", async () => {
    const sheet = `<cols><col min="3" max="3" hidden="1"/></cols><sheetData>
      <row r="2"><c r="B2" s="1" t="s"><v>0</v></c><c r="C2" t="s"><v>2</v></c><c r="D2" s="1" t="s"><v>1</v></c><c r="E2" s="1" t="inlineStr"><is><r><t>Sh</t></r><r><t>are</t></r></is></c><c r="F2" s="1" t="s"><v>3</v></c></row>
      <row r="3" hidden="1"><c r="B3" t="inlineStr"><is><t>hidden row</t></is></c></row>
      <row r="4"><c r="B4" t="s"><v>4</v></c><c r="D4" s="2"><v>1185.6400000000001</v></c><c r="E4" s="3"><v>0.15</v></c><c r="F4" s="4"><v>45658</v></c></row>
      <row r="5"><c r="B5"><f>SUM(D4)</f></c><c r="D5"><v>12</v></c><c r="E5" t="b"><v>1</v></c><c r="F5" t="e"><v>#DIV/0!</v></c></row>
    </sheetData>`;
    expect(
      await headOf(
        workbook(sheet, ["Item", "Cost", "hidden column", "Since", "Rent"]),
      ),
    ).toMatchInlineSnapshot(`
      [
        "Item bold on #2f5597 in #ffffff | Cost bold on #2f5597 in #ffffff | Share bold on #2f5597 in #ffffff | Since bold on #2f5597 in #ffffff",
        "Rent | $1,185.64 | 15% | 1/1/2025",
        " | 12 | TRUE | #DIV/0!",
      ]
    `);
  });

  it("reads the sheet the workbook opens on, over the first visible one", async () => {
    const sheet = `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>budget sheet</t></is></c></row></sheetData>`;
    expect(await headOf(workbook(sheet, [], { activeTab: 2 }))).toEqual([
      "summary sheet",
    ]);
    expect(await headOf(workbook(sheet, [], { activeTab: 0 }))).toEqual([
      "budget sheet",
    ]);
  });

  it("refuses a file that is not a ZIP package, leaving it to the system", async () => {
    await expect(
      headOf(
        Buffer.from("not a workbook at all, an encrypted one is not a ZIP"),
      ),
    ).rejects.toThrow("not a ZIP file");
  });
});

describe("collect", () => {
  it("stops inflating a part at the cap rather than inflating it whole", async () => {
    const bomb = deflateRawSync(Buffer.alloc(64 * 1024 * 1024, 0x61));
    const inflate = createInflateRaw();
    const text = await collect(
      Readable.from([bomb]).pipe(inflate),
      1024 * 1024,
    );
    expect(text.length).toBe(1024 * 1024);
    // What the inflating took in before it stopped.
    expect(inflate.bytesWritten).toBeLessThan(bomb.length / 4);
  });

  it("stops once what has come is enough", async () => {
    const part = deflateRawSync(Buffer.from("<si/>".repeat(100_000)));
    const text = await collect(
      Readable.from([part]).pipe(createInflateRaw()),
      64 * 1024 * 1024,
      (sofar) => sofar.length > 10,
    );
    expect(text.length).toBeLessThan(100_000);
  });
});
