import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { drawnPdf } from "../../test/helpers/drawn-pdf";
import { withPageOfPdf } from "./page-of-pdf";
import { decodePng } from "./png";

describe("withPageOfPdf", () => {
  it("prints a PDF as a page of its pages' pictures, each at its size, and clears them away after", async () => {
    const pdf = drawnPdf([
      { content: "0 0 0 rg 0 0 36 36 re f", size: 72 },
      { content: "1 0 0 rg 0 0 36 36 re f", size: 144 },
    ]);

    const printed = await withPageOfPdf(pdf, "Invoice.pdf", async (page) => {
      const html = await readFile(page, "utf8");
      const second = await readFile(
        path.join(path.dirname(page), "page-2.png"),
      );
      return {
        folder: path.dirname(page),
        html,
        width: decodePng(second).width,
      };
    });

    expect(printed.html).toContain("<title>Invoice.pdf</title>");
    expect(printed.html).toContain("@page { size: 72pt 72pt; margin: 0; }");
    expect(printed.html).toContain(
      '<img src="page-1.png" style="width:72pt;height:72pt"><img src="page-2.png" style="width:144pt;height:144pt">',
    );
    // Drawn at 300 dpi: 2 inches.
    expect(printed.width).toBe(600);
    await expect(access(printed.folder)).rejects.toThrow();
  });
});
