import { describe, expect, it } from "vitest";

import { configOverPort } from "../../../test/helpers/config-over-port";
import { type WorkspaceConfig } from "../../../types";

type Printing = NonNullable<WorkspaceConfig["printing"]>;

describe("printing as the host reaches it through main", () => {
  it("carries a PDF's bytes and each page's picture across a port unchanged", async () => {
    const pdf = Buffer.from("%PDF-1.7 a page\n%%EOF");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255]);
    const pictured: { dpi: number; pdf: Uint8Array }[] = [];
    const printing: Printing = {
      pagePictures: (bytes, dpi) => {
        pictured.push({ dpi, pdf: bytes });
        return Promise.resolve([
          { color: false, height: 792, png, width: 612 },
        ]);
      },
      pdfOfPage: () => Promise.resolve(pdf),
      printSilently: () => Promise.resolve(),
    };
    const served = configOverPort({
      captureException: () => undefined,
      printing,
    }).printing;

    const made = await served?.pdfOfPage("/page.html");
    const pictures = await served?.pagePictures(pdf, 72);

    expect(made).toEqual(pdf);
    expect(Buffer.from(pictured[0]?.pdf ?? [])).toEqual(pdf);
    expect(pictured[0]?.dpi).toBe(72);
    expect(pictures).toEqual([{ color: false, height: 792, png, width: 612 }]);
  });

  it("hands a print job to main and answers once main has", async () => {
    const jobs: unknown[] = [];
    const job = {
      copies: 2,
      file: "page.pdf",
      pages: "1-3",
      paper: { height: 842, width: 595 },
      printer: "Office",
      sides: "long" as const,
    };
    const served = configOverPort({
      captureException: () => undefined,
      printing: {
        pagePictures: () => Promise.resolve([]),
        pdfOfPage: () => Promise.resolve(new Uint8Array()),
        printSilently: (printed) => {
          jobs.push(printed);
          return Promise.resolve();
        },
      },
    }).printing;

    await served?.printSilently(job);

    expect(jobs).toEqual([job]);
  });
});
