import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

import { pagePictures } from "./print-preview";

vi.mock("electron", () => ({
  nativeImage: { createFromBitmap: () => ({ toPNG: () => Buffer.alloc(0) }) },
}));
vi.mock("./resource-path", () => ({
  getResourcePath: () =>
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
}));

/** A blank page with a form box, whose value is kept with no picture of it. */
const FILLED_FORM = `%PDF-1.7
1 0 obj
<</Type/Catalog/Pages 2 0 R/AcroForm<</Fields[4 0 R]/NeedAppearances true/DA(/F 12 Tf 0 g)/DR<</Font<</F 5 0 R>>>>>>>>
endobj
2 0 obj
<</Type/Pages/Count 1/Kids[3 0 R]>>
endobj
3 0 obj
<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Annots[4 0 R]>>
endobj
4 0 obj
<</Type/Annot/Subtype/Widget/FT/Tx/T(name)/V(Rosa Lind)/F 4/DA(/F 12 Tf 0 g)/Rect[20 60 280 90]/P 3 0 R>>
endobj
5 0 obj
<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>
endobj
trailer
<</Size 6/Root 1 0 R>>
%%EOF
`;

describe("pagePictures", () => {
  it("shows what is typed in a form, on every call", async () => {
    for (const _ of [1, 2]) {
      const [page] = await pagePictures(Buffer.from(FILLED_FORM, "latin1"), 72);
      // Inside the box, which is 110 to 140 points from the top.
      expect(page?.ink?.top).toBeGreaterThan(110);
      expect(page?.ink?.bottom).toBeLessThan(140);
    }
  });

  it("refuses a file that is no PDF", async () => {
    await expect(pagePictures(Buffer.from("<html>"), 72)).rejects.toThrow(
      "couldn’t be read",
    );
  });
});
