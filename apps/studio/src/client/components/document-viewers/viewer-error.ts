import { type PdfErrorCode } from "@embedpdf/models";
import { createContext } from "react";

/**
 * A PDF that PDFium refused to open, with what it said about why.
 *
 * `reason` is decided by the viewer, which already loads `@embedpdf/models`,
 * so this module needs only its types and stays out of the eager bundle's way.
 * A password or a file that is not a PDF is the file's state rather than a
 * fault in the viewer, so neither is reported.
 */
export class PdfOpenError extends Error {
  readonly code: PdfErrorCode | undefined;
  readonly details: unknown;
  readonly reason: "format" | "other" | "password";

  constructor({
    code,
    details,
    reason,
  }: {
    code: PdfErrorCode | undefined;
    details: unknown;
    reason: PdfOpenError["reason"];
  }) {
    super("This PDF could not be opened.");
    this.name = "PdfOpenError";
    this.code = code;
    this.details = details;
    this.reason = reason;
  }
}

/**
 * A file that does not read as the zip it is named as: cut short by a download
 * that stopped or is still arriving, one part of a split archive, or another
 * format under a zip's name. Like a PDF that is not a PDF, that is the file's
 * state, so it is not reported.
 */
export class ArchiveFormatError extends Error {
  constructor(cause: unknown) {
    super("This archive could not be read.", { cause });
    this.name = "ArchiveFormatError";
  }
}

/**
 * The error a `ViewerSurface` caught, for the fallback card it draws. The card
 * is built by the caller before anything fails, so this is how it learns why.
 */
export const ViewerErrorContext = createContext<unknown>(undefined);

/**
 * How the fallback card asks for the password a locked file opens with; null
 * where there is no viewer behind it to try one.
 */
export const ViewerPasswordContext = createContext<null | {
  isChecking: boolean;
  /** The last password tried did not open the file. */
  isWrong: boolean;
  onSubmit: (password: string) => void;
}>(null);

/**
 * The line the fallback card shows under the file's facts, for a failure the
 * file itself explains; undefined for any other, where the card alone says
 * there is no preview.
 */
export function describeViewerError(error: unknown) {
  if (error instanceof PdfOpenError && error.reason === "password") {
    return "This PDF is password protected";
  }
  return undefined;
}

/**
 * What to report for a viewer that threw, or `null` for a failure
 * the file itself explains.
 */
export function viewerErrorReport(error: unknown) {
  if (error instanceof ArchiveFormatError) {
    return null;
  }
  if (!(error instanceof PdfOpenError)) {
    return {};
  }
  if (error.reason !== "other") {
    return null;
  }
  return { pdfErrorCode: error.code };
}
