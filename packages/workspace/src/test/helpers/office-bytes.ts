import path from "node:path";

import { zipOf } from "../../lib/office/zip.ts";

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NAMESPACES = [
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"',
  'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"',
  `xmlns:r="${R}"`,
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"',
  'xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"',
].join(" ");
const SHEET = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"`;

/** Parts by name. An XML part is given as its root element, without namespaces. */
type Parts = Record<string, string>;
/** What a part names: an id to its type and the part, from the package's root. */
type Links = Record<string, Record<string, [type: string, target: string]>>;

/** An Office file of `parts`, each linked to others as `links` says. */
function officeBytes(parts: Parts, links: Links): Buffer {
  const files = new Map<string, Buffer | string>();
  for (const [part, named] of Object.entries(links)) {
    const folder = part === "" ? "" : `${path.posix.dirname(part)}/`;
    files.set(
      `${folder}_rels/${part === "" ? "" : path.posix.basename(part)}.rels`,
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Object.entries(
        named,
      )
        .map(
          ([id, [type, target]]) =>
            `<Relationship Id="${id}" Type="${R}/${type}" Target="${target.includes(":") ? target : `/${target}`}"${target.includes(":") ? ' TargetMode="External"' : ""}/>`,
        )
        .join("")}</Relationships>`,
    );
  }
  for (const [name, content] of Object.entries(parts)) {
    files.set(
      name,
      content.replace(
        /^<([\w:]+)/,
        `<$1 ${name.startsWith("xl/") && !name.includes("drawing") && !name.includes("chart") ? SHEET : NAMESPACES}`,
      ),
    );
  }
  return zipOf(files);
}

/** A Word file: its body, and other parts by type, as `{ comments: "<w:comments>…" }`. */
export function docxBytes(
  body: string,
  extra: Parts = {},
  links: Record<string, [type: string, target: string]> = {},
): Buffer {
  return officeBytes(
    {
      "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>`,
      ...Object.fromEntries(
        Object.entries(extra).map(([type, xml]) => [`word/${type}.xml`, xml]),
      ),
    },
    {
      "": { rId1: ["officeDocument", "word/document.xml"] },
      "word/document.xml": {
        ...Object.fromEntries(
          Object.keys(extra).map((type) => [
            type,
            [type.replace(/\d+$/, ""), `word/${type}.xml`],
          ]),
        ),
        ...links,
      },
    },
  );
}

/** A deck: what is in each slide's shape tree, or that and more of a slide. */
export function pptxBytes(
  slides: (
    | string
    | {
        attributes?: string;
        links?: Record<string, [type: string, target: string]>;
        shapes: string;
      }
  )[],
  parts: Parts = {},
  links: Links = {},
): Buffer {
  const all = slides.map((slide) =>
    typeof slide === "string" ? { shapes: slide } : slide,
  );
  const partOf = (index: number) => `ppt/slides/slide${index + 1}.xml`;
  return officeBytes(
    {
      "ppt/presentation.xml": `<p:presentation><p:sldIdLst>${all.map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="1000" cy="500"/></p:presentation>`,
      ...Object.fromEntries(
        all.map(({ attributes = "", shapes }, index) => [
          partOf(index),
          `<p:sld ${attributes}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`,
        ]),
      ),
      ...parts,
    },
    {
      "": { rId1: ["officeDocument", "ppt/presentation.xml"] },
      "ppt/presentation.xml": {
        ...Object.fromEntries(
          all.map((_, i) => [`s${i + 1}`, ["slide", partOf(i)]]),
        ),
        ...links["ppt/presentation.xml"],
      },
      ...Object.fromEntries(
        all.map(({ links: own = {} }, i) => [partOf(i), own]),
      ),
      ...Object.fromEntries(
        Object.entries(links).filter(
          ([part]) => part !== "ppt/presentation.xml",
        ),
      ),
    },
  );
}

/** A workbook: each sheet's rows, and what else the sheet has after them. */
export function xlsxBytes(
  sheets: {
    after?: string;
    attributes?: string;
    before?: string;
    links?: Record<string, [type: string, target: string]>;
    name: string;
    rows: string;
  }[],
  {
    parts = {},
    strings,
    styles,
  }: { parts?: Parts; strings?: string[]; styles?: string } = {},
): Buffer {
  const partOf = (index: number) => `xl/worksheets/sheet${index + 1}.xml`;
  return officeBytes(
    {
      "xl/workbook.xml": `<workbook><sheets>${sheets.map(({ attributes = "", name }, i) => `<sheet name="${name}" sheetId="${i + 1}" ${attributes} r:id="s${i + 1}"/>`).join("")}</sheets></workbook>`,
      ...(strings && {
        "xl/sharedStrings.xml": `<sst>${strings.map((text) => `<si><t>${text}</t></si>`).join("")}</sst>`,
      }),
      ...(styles && { "xl/styles.xml": styles }),
      ...Object.fromEntries(
        sheets.map(({ after = "", before = "", rows }, index) => [
          partOf(index),
          `<worksheet>${before}<sheetData>${rows}</sheetData>${after}</worksheet>`,
        ]),
      ),
      ...parts,
    },
    {
      "": { rId1: ["officeDocument", "xl/workbook.xml"] },
      "xl/workbook.xml": {
        ...Object.fromEntries(
          sheets.map((_, i) => [`s${i + 1}`, ["worksheet", partOf(i)]]),
        ),
        ...(strings && { strings: ["sharedStrings", "xl/sharedStrings.xml"] }),
        ...(styles && { styles: ["styles", "xl/styles.xml"] }),
      },
      ...Object.fromEntries(
        sheets.map(({ links = {} }, i) => [partOf(i), links]),
      ),
    },
  );
}
