import { afterEach, describe, expect, it, vi } from "vitest";

import { pdfBytes } from "../../test/helpers/pdf-bytes";
import * as pdfPages from "./pdf-pages";
import {
  parsePages,
  PDF_READ_TOKENS,
  pdfReadOutput,
  readPdf,
  zoomPdfPage,
} from "./read-pdf";

const { signal } = new AbortController();
const plots = (count: number, words = "") =>
  Array.from({ length: count }, (_, index) => `Plot ${index + 1}${words}`);

async function shown({
  endMissing = false,
  pages,
  pdf,
  room = PDF_READ_TOKENS,
  textOnly = false,
}: {
  endMissing?: boolean;
  pages?: string;
  pdf: Buffer;
  room?: number;
  textOnly?: boolean;
}) {
  const result = await readPdf({
    asked: pages === undefined ? undefined : parsePages(pages),
    endMissing,
    pdf,
    room,
    signal,
    textOnly,
  });
  if (result.state !== "read") {
    throw new Error(result.state);
  }
  const { content, read } = result;
  const items = pdfReadOutput({ content, filePath: "./a.pdf", read }).map(
    (item) => (item.type === "text" ? item.text : item.mediaType),
  );
  return {
    head: items[0],
    items,
    pictured: read.pages.flatMap(({ page, picture }) =>
      picture ? [page] : [],
    ),
    texted: read.pages.map(({ page }) => page),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parsePages", () => {
  it.each([
    ["3", [{ first: 3, last: 3 }]],
    [
      " 3, 5,8-10",
      [
        { first: 3, last: 3 },
        { first: 5, last: 5 },
        { first: 8, last: 10 },
      ],
    ],
    ["12–", [{ first: 12, last: Number.MAX_SAFE_INTEGER }]],
    ["0", undefined],
    ["9-2", undefined],
    ["3,", undefined],
    ["last", undefined],
  ])("reads %j", (typed, ranges) => {
    expect(parsePages(typed)).toEqual(ranges);
  });
});

describe("readPdf", () => {
  // The whole of what the agent reads, kept so a change to it shows in review.
  it("gives each page's text and then its picture", async () => {
    const { items } = await shown({ pdf: pdfBytes({ pages: ["Pears", ""] }) });
    expect(items).toMatchInlineSnapshot(`
      [
        "PDF file: \`./a.pdf\`, all 2 pages, each as text and a picture. To magnify part of a page, pass its number as \`pages\` and a \`region\` in the pixels of its picture.",
        "--- Page 1 (picture, 1344x896 px) ---
      Pears",
        "image/png",
        "--- Page 2 (picture, 1344x896 px) ---
      [No text on this page: a scan, a drawing or blank.]",
        "image/png",
      ]
    `);
  });

  it("pictures the first 20 pages of a longer file and says what it left", async () => {
    const { head, pictured, texted } = await shown({
      pdf: pdfBytes({ pages: plots(26) }),
    });
    expect(pictured).toHaveLength(20);
    expect(texted).toHaveLength(26);
    expect(head).toMatchInlineSnapshot(
      `"PDF file: \`./a.pdf\`, all 26 pages. Below: the text of pages 1-26 and pictures of pages 1-20. Of pages 21-26 you have the text alone: a chart, a scan, a crossed-out line, a highlight or a color there is not in it, and nothing marks where one was. To see pages, pass \`pages\`, as "21-40" or "3,5,8-10", at most 20 pictures at a time; to find the page something is on, use \`darkline find\`. To magnify part of a page, pass its number as \`pages\` and a \`region\` in the pixels of its picture."`,
    );
  });

  it("pictures the pages asked for, wherever they are", async () => {
    const { head, pictured } = await shown({
      pages: "2,24-30",
      pdf: pdfBytes({ pages: plots(26) }),
    });
    expect(pictured).toEqual([2, 24, 25, 26]);
    expect(head).toMatchInlineSnapshot(
      `"PDF file: \`./a.pdf\`, pages 2, 24-26 of 26, each as text and a picture. To magnify part of a page, pass its number as \`pages\` and a \`region\` in the pixels of its picture."`,
    );
  });

  it("gives as much text as fits and names the pages it left out", async () => {
    const { head, texted } = await shown({
      pdf: pdfBytes({ pages: plots(30, " x".repeat(2000)) }),
    });
    expect(texted.length).toBeLessThan(30);
    expect(head).toContain(`Nothing of pages ${texted.length + 1}-30 is here`);
  });

  it("shrinks to the room there is, text before pictures", async () => {
    const pdf = pdfBytes({ pages: plots(14) });
    const some = await shown({ pdf, room: 9000 });
    expect(some.texted).toHaveLength(14);
    expect(some.pictured).toEqual([1, 2, 3, 4, 5]);
    expect(some.head).toMatchInlineSnapshot(
      `"PDF file: \`./a.pdf\`, all 14 pages. Below: the text of pages 1-14 and pictures of pages 1-5. Of pages 6-14 you have the text alone: a chart, a scan, a crossed-out line, a highlight or a color there is not in it, and nothing marks where one was. Less is shown than usual, to fit the room left in this chat. To see pages, pass \`pages\`, as "21-40" or "3,5,8-10", at most 20 pictures at a time; to find the page something is on, use \`darkline find\`. To magnify part of a page, pass its number as \`pages\` and a \`region\` in the pixels of its picture."`,
    );
    const none = await shown({ pdf, room: 0 });
    expect(none.pictured).toEqual([]);
  });

  it("says which page is a picture alone where its text did not fit", async () => {
    const { head, items, pictured } = await shown({
      pages: "1-2",
      pdf: pdfBytes({ pages: plots(3, " pruned".repeat(1000)) }),
      room: 6000,
    });
    expect(pictured).toEqual([1, 2]);
    expect(items.join("\n")).toContain("[Its text is left out.]");
    expect(head).toMatchInlineSnapshot(
      `"PDF file: \`./a.pdf\`, pages 1-2 of 3. Below: the text of page 1 and pictures of pages 1-2. Of page 2 you have the picture alone: for the text too, read it again with \`pages\`. Less is shown than usual, to fit the room left in this chat. To magnify part of a page, pass its number as \`pages\` and a \`region\` in the pixels of its picture."`,
    );
  });

  it("says nothing of room where a smaller room cost no page", async () => {
    const { head, pictured } = await shown({
      pdf: pdfBytes({ pages: plots(26) }),
      room: PDF_READ_TOKENS - 3000,
    });
    expect(pictured).toHaveLength(20);
    expect(head).not.toContain("Less is shown");
  });

  it("gives a model that takes no pictures the text, saying what that loses", async () => {
    const { items } = await shown({
      pdf: pdfBytes({ pages: ["Pears"] }),
      textOnly: true,
    });
    expect(items).toMatchInlineSnapshot(`
      [
        "PDF file: \`./a.pdf\`, its one page, as text. Read for a model that takes no pictures: what only shows (a chart, a photo, a crossed-out line, a highlight, a color) is not here, and nothing marks where it was. \`darkline export './a.pdf' --to md --ocr auto\` keeps tables and reads scanned pages.",
        "--- Page 1 ---
      Pears",
      ]
    `);
  });

  it("keeps the other pages when one cannot be drawn or read", async () => {
    const draw = pdfPages.pdfPictures;
    vi.spyOn(pdfPages, "pdfPictures").mockImplementation(async (options) => {
      const answer = await draw(options);
      return answer.state === "done"
        ? {
            ...answer,
            failed: [2],
            pages: answer.pages.filter(({ page }) => page !== 2),
          }
        : answer;
    });
    const { head, pictured, texted } = await shown({
      pdf: pdfBytes({ pages: plots(3) }),
    });
    expect({ pictured, texted }).toEqual({
      pictured: [1, 3],
      texted: [1, 2, 3],
    });
    expect(head).toMatchInlineSnapshot(
      `"PDF file: \`./a.pdf\`, all 3 pages. Below: the text of pages 1-3 and pictures of pages 1, 3. No picture could be made of page 2 here: try \`darkline render './a.pdf' -p 2 -o page.png\` and read that. To magnify part of a page, pass its number as \`pages\` and a \`region\` in the pixels of its picture."`,
    );
  });

  it("keeps the text when no page can be drawn", async () => {
    vi.spyOn(pdfPages, "pdfPictures").mockRejectedValue(new Error("stuck"));
    const { head, texted } = await shown({
      pdf: pdfBytes({ pages: plots(2) }),
    });
    expect(texted).toEqual([1, 2]);
    expect(head).toContain("No picture could be made of pages 1-2");
  });
});

describe("zoomPdfPage", () => {
  const pdf = pdfBytes({ pages: ["Pears", "Plums"] });
  it("magnifies a part of the page named", async () => {
    const region = { x1: 60, x2: 360, y1: 100, y2: 300 };
    const zoomed = await zoomPdfPage({ page: 2, pdf, region, signal });
    expect(zoomed?._unsafeUnwrap()).toMatchObject({
      page: 2,
      pageCount: 2,
      region,
      view: { height: 896, width: 1344 },
    });
  });
});
