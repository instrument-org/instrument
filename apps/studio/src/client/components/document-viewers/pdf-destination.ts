import {
  PdfActionType,
  type PdfDestinationObject,
  type PdfLinkTarget,
  type PdfPageObject,
  PdfZoomMode,
  type Position,
} from "@embedpdf/models";

/** The place in its own document a link or a contents entry goes to, if it goes to one. */
export function destinationOf(
  target: PdfLinkTarget | undefined,
): PdfDestinationObject | undefined {
  const destination =
    target?.type === "destination"
      ? target.destination
      : target?.action.type === PdfActionType.Goto
        ? target.action.destination
        : undefined;
  // PDFium answers -1 for a page the document does not have.
  return destination && destination.pageIndex >= 0 ? destination : undefined;
}

/**
 * The address a link opens, if it opens one a click may follow. Anything else
 * a PDF can name, such as a program to start or a file beside it, is left
 * alone.
 */
export function addressOf(
  target: PdfLinkTarget | undefined,
): string | undefined {
  if (target?.type !== "action" || target.action.type !== PdfActionType.URI) {
    return undefined;
  }
  const uri = target.action.uri.trim();
  if (/^(?:https?:\/\/|mailto:)/i.test(uri)) {
    return uri;
  }
  return /^www\./i.test(uri) ? `http://${uri}` : undefined;
}

/**
 * Where on its page a destination is, measured from the page's top left as
 * the viewer scrolls; undefined for one that names only the page. PDF counts
 * up from the bottom of the page's crop box.
 */
export function placeOnPage(
  destination: PdfDestinationObject,
  page: PdfPageObject,
): Position | undefined {
  const { view, zoom } = destination;
  let left = 0;
  let top: number | undefined;
  switch (zoom.mode) {
    case PdfZoomMode.FitBoundingBoxHorizontal:
    case PdfZoomMode.FitHorizontal: {
      top = view[0];
      break;
    }
    case PdfZoomMode.FitRectangle: {
      top = view[3];
      break;
    }
    case PdfZoomMode.XYZ: {
      left = zoom.params.x;
      // The engine writes 0 for a height the PDF leaves out.
      top = zoom.params.y === 0 ? undefined : zoom.params.y;
      break;
    }
    default: {
      break;
    }
  }
  if (top === undefined) {
    return undefined;
  }
  const crop = page.boxes?.crop;
  const fromTop = page.size.height - (top - (crop?.bottom ?? 0));
  return {
    x: Math.max(0, left - (crop?.left ?? 0)),
    y: Math.min(Math.max(0, fromTop), page.size.height),
  };
}
