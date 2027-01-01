import { type Box } from "./cups";

/**
 * A PDF whose every page is cut down to the printer's printable area, with
 * nothing on it moved: each page's MediaBox becomes the printable area, so
 * the page is smaller and starts where the printer starts printing.
 *
 * A print system shrinks a page that is larger than what the printer can
 * print until it fits, which turns a 1 in label into 0.96 in. A page that is
 * exactly the printable area has nothing to shrink, and placed in that area
 * it lands where the full page would have put it: true size.
 *
 * Done as an incremental update (new page objects and an xref section after
 * the file's end), which leaves every other byte where it was, for PDFs with
 * a classic cross-reference table and their page objects in plain text, as
 * Chromium writes them. Anything else is refused rather than guessed at: one
 * saved again by adding to its end, as signing does, has older copies of its
 * pages that some print systems would print, and an encrypted one is blank
 * without the key its own trailer names.
 */
export function fitToPrintableArea(pdf: Uint8Array, area: Box): Uint8Array {
  const text = Buffer.from(pdf).toString("latin1");
  const startxref = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text);
  if (!startxref) {
    throw new Error("the PDF has no cross-reference table at its end");
  }
  const trailer = /trailer\s*<<([\s\S]*?)>>\s*startxref\s+\d+\s+%%EOF\s*$/.exec(
    text,
  );
  if (!trailer) {
    throw new Error(
      "the PDF keeps its cross-references in a stream, which this cannot update",
    );
  }
  // A PDF laid out for the web has a second section from the start, at 0.
  if ([...text.matchAll(/startxref\s+0*[1-9]\d*\s+%%EOF/g)].length > 1) {
    throw new Error("the PDF was saved again after it was made");
  }
  if (/\/Encrypt\b/.test(trailer[1] ?? "")) {
    throw new Error("the PDF is encrypted");
  }
  const size = Number(/\/Size\s+(\d+)/.exec(trailer[1] ?? "")?.[1]);
  const root = /\/Root\s+(\d+ \d+ R)/.exec(trailer[1] ?? "")?.[1];
  const info = /\/Info\s+(\d+ \d+ R)/.exec(trailer[1] ?? "")?.[1];
  if (!size || !root) {
    throw new Error("the PDF's trailer names no /Size or /Root");
  }
  const pages = [
    ...text.matchAll(/(?:^|\n)(\d+) (\d+) obj\s*(<<[\s\S]*?)\s*endobj/g),
  ].filter(([, , , body]) => /\/Type\s*\/Page(?![a-zA-Z])/.test(body ?? ""));
  if (pages.length === 0) {
    throw new Error("no page objects in the PDF's text");
  }
  const box = `[${[area.left, area.bottom, area.right, area.top].map((n) => round(n)).join(" ")}]`;
  let out = text.endsWith("\n") ? text : `${text}\n`;
  const offsets: { generation: string; id: number; offset: number }[] = [];
  for (const [, id = "", generation = "", body = ""] of pages) {
    const cut = (
      /\/MediaBox\s*\[[^\]]*\]/.test(body)
        ? body.replace(/\/MediaBox\s*\[[^\]]*\]/, `/MediaBox ${box}`)
        : body.replace(/^<</, `<</MediaBox ${box}\n`)
    ).replace(/\/(?:CropBox|BleedBox|TrimBox|ArtBox)\s*\[[^\]]*\]/g, "");
    offsets.push({
      generation,
      id: Number(id),
      offset: Buffer.byteLength(out, "latin1"),
    });
    out += `${id} ${generation} obj\n${cut}\nendobj\n`;
  }
  const xrefAt = Buffer.byteLength(out, "latin1");
  out += "xref\n";
  for (const { generation, id, offset } of offsets.toSorted(
    (a, b) => a.id - b.id,
  )) {
    out += `${id} 1\n${String(offset).padStart(10, "0")} ${generation.padStart(5, "0")} n \n`;
  }
  out += `trailer\n<</Size ${size}\n/Root ${root}${info ? `\n/Info ${info}` : ""}\n/Prev ${startxref[1] ?? ""}>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

function round(n: number): string {
  return String(Math.round(n * 10_000) / 10_000);
}

/** Each page's size in points, from the MediaBox in the newest copy of its page object, in file order. */
export function pageSizes(
  pdf: Uint8Array,
): { height: number; width: number }[] {
  const text = Buffer.from(pdf).toString("latin1");
  const objects = new Map(
    [...text.matchAll(/(?:^|\n)(\d+) \d+ obj\s*(<<[\s\S]*?)\s*endobj/g)].map(
      ([, id = "", body = ""]) => [id, body],
    ),
  );
  return [...objects.values()]
    .filter((body) => /\/Type\s*\/Page(?![a-zA-Z])/.test(body))
    .map((body) => {
      const [left = 0, bottom = 0, right = 0, top = 0] = (
        /\/MediaBox\s*\[([^\]]*)\]/.exec(body)?.[1] ?? ""
      )
        .trim()
        .split(/\s+/)
        .map(Number);
      return { height: top - bottom, width: right - left };
    });
}
