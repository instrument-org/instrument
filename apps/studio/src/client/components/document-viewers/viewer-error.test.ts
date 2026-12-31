import { describe, expect, it } from "vitest";

import {
  ArchiveFormatError,
  describeViewerError,
  PdfOpenError,
  viewerErrorReport,
} from "./viewer-error";

const pdfError = (code: string | undefined, reason: PdfOpenError["reason"]) =>
  new PdfOpenError({ code, details: "from the engine", reason });

describe("viewer errors", () => {
  it.each([
    {
      description: "This PDF is password protected",
      error: pdfError("locked", "password"),
      name: "password",
      report: null,
    },
    {
      description: undefined,
      error: pdfError("invalid-input", "format"),
      name: "not a PDF",
      report: null,
    },
    {
      description: undefined,
      error: pdfError("operation-failed", "other"),
      name: "any other failure of the engine",
      report: { pdfErrorCode: "operation-failed" },
    },
    {
      description: undefined,
      error: new ArchiveFormatError(new Error("from zip.js")),
      name: "not a zip",
      report: null,
    },
    {
      description: undefined,
      error: new Error("chunk failed to load"),
      name: "an error from another viewer",
      report: {},
    },
  ])("$name", ({ description, error, report }) => {
    expect(describeViewerError(error)).toBe(description);
    expect(viewerErrorReport(error)).toEqual(report);
  });

  it("carries the code and details on the thrown error", () => {
    const error = pdfError("locked", "password");
    expect({
      code: error.code,
      details: error.details,
      message: error.message,
    }).toMatchInlineSnapshot(`
      {
        "code": "locked",
        "details": "from the engine",
        "message": "This PDF could not be opened.",
      }
    `);
  });
});
