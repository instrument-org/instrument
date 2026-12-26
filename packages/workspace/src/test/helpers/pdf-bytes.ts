/**
 * A PDF with a line of text on each page, small enough to build in a test.
 * `typed` is what someone typed in a form box on the first page, kept as Acrobat
 * keeps it before it is printed: a value, with no picture of it on the page.
 * `drawing` is more of one page, in PDF's own drawing operators, whose font is
 * `/F`. `link` makes a page's line of text a link. `locked` asks for a password
 * that nothing matches.
 */
export function pdfBytes({
  drawing,
  link,
  locked = false,
  pages,
  typed,
}: {
  drawing?: { operators: string; page: number };
  link?: { address: string; page: number };
  locked?: boolean;
  pages: string[];
  typed?: string;
}): Buffer {
  const pageAt = (index: number) => 5 + index * 2;
  const boxAt = pageAt(pages.length);
  const objects = [
    `<</Type/Catalog/Pages 2 0 R${typed === undefined ? "" : `/AcroForm<</Fields[${boxAt} 0 R]/NeedAppearances true/DA(/F 12 Tf 0 g)/DR<</Font<</F 3 0 R>>>>>>`}>>`,
    `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, index) => `${pageAt(index)} 0 R`).join(" ")}]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>",
    `<</Filter/Standard/V 1/R 2/P -4/O<${"11".repeat(32)}>/U<${"22".repeat(32)}>>>`,
    ...pages.flatMap((text, index) => {
      const content = [
        text === "" ? "" : `BT/F 24 Tf 20 150 Td(${text})Tj ET`,
        drawing?.page === index + 1 ? drawing.operators : "",
      ].join("\n");
      return [
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Resources<</Font<</F 3 0 R>>>>/Contents ${pageAt(index) + 1} 0 R${index === 0 && typed !== undefined ? `/Annots[${boxAt} 0 R]` : link?.page === index + 1 ? `/Annots[<</Type/Annot/Subtype/Link/Rect[15 140 290 175]/A<</S/URI/URI(${link.address})>>>>]` : ""}>>`,
        `<</Length ${content.length}>>stream\n${content}\nendstream`,
      ];
    }),
    ...(typed === undefined
      ? []
      : [
          `<</Type/Annot/Subtype/Widget/FT/Tx/T(name)/V(${typed})/F 4/DA(/F 12 Tf 0 g)/Rect[20 60 280 90]/P ${pageAt(0)} 0 R>>`,
        ]),
  ];
  let file = "%PDF-1.7\n";
  const offsets = objects.map((object, index) => {
    const at = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xrefAt = file.length;
  const id = "33".repeat(16);
  file += [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((at) => `${at.toString().padStart(10, "0")} 00000 n \n`),
    `trailer<</Size ${objects.length + 1}/Root 1 0 R/ID[<${id}><${id}>]${locked ? "/Encrypt 4 0 R" : ""}>>\n`,
    `startxref\n${xrefAt}\n%%EOF\n`,
  ].join("");
  return Buffer.from(file, "latin1");
}
