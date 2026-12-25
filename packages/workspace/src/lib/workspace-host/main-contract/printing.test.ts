import { describe, expect, it } from "vitest";

import { configOverPort } from "../../../test/helpers/config-over-port";
import { type WorkspaceConfig } from "../../../types";

type Printing = NonNullable<WorkspaceConfig["printing"]>;

describe("printing as the host reaches it through main", () => {
  it("carries a PDF's bytes across a port unchanged", async () => {
    const pdf = Buffer.from("%PDF-1.7 a page\n%%EOF");
    const printing: Printing = {
      pdfOfPage: () => Promise.resolve(pdf),
      printSilently: () => Promise.resolve(),
    };
    const served = configOverPort({
      captureException: () => undefined,
      printing,
    }).printing;

    const made = await served?.pdfOfPage("/page.html");

    expect(made).toEqual(pdf);
  });

  it("hands a print job to main and answers once main has", async () => {
    const jobs: unknown[] = [];
    const job = {
      copies: 2,
      file: "page.html",
      pages: "1-3",
      paper: { height: 842, width: 595 },
      printer: "Office",
      sides: "long" as const,
    };
    const served = configOverPort({
      captureException: () => undefined,
      printing: {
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
