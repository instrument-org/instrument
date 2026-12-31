import {
  PdfActionType,
  type PdfDestinationObject,
  type PdfPageObject,
  PdfZoomMode,
} from "@embedpdf/models";
import { describe, expect, it } from "vitest";

import { addressOf, destinationOf, placeOnPage } from "./pdf-destination";

const uri = (address: string) => ({
  action: { type: PdfActionType.URI as const, uri: address },
  type: "action" as const,
});

describe("addressOf", () => {
  it.each([
    ["https://example.com/a", "https://example.com/a"],
    ["mailto:sam@example.com", "mailto:sam@example.com"],
    ["www.example.com", "http://www.example.com"],
    ["javascript:alert(1)", undefined],
    ["file:///etc/hosts", undefined],
  ])("%s", (address, expected) => {
    expect(addressOf(uri(address))).toBe(expected);
  });

  it("opens no program or file a PDF names", () => {
    expect(
      addressOf({
        action: {
          path: "https://example.com/tool.exe",
          type: PdfActionType.LaunchAppOrOpenFile,
        },
        type: "action",
      }),
    ).toBeUndefined();
  });
});

const at = (
  zoom: PdfDestinationObject["zoom"],
  view: number[] = [],
): PdfDestinationObject => ({ pageIndex: 0, view, zoom });

it("goes nowhere for a page the document does not have", () => {
  const destination = {
    ...at({ mode: PdfZoomMode.FitPage }),
    pageIndex: -1,
  };
  expect(destinationOf({ destination, type: "destination" })).toBeUndefined();
});

describe("placeOnPage", () => {
  // 600 by 700 showing of a page whose crop box starts 50 across and 100 up.
  const crop = { bottom: 100, left: 50, right: 650, top: 800 };
  const page: PdfPageObject = {
    boxes: { crop, media: crop },
    index: 0,
    objectNumber: 1,
    rotation: 0,
    size: { height: 700, width: 600 },
  };
  const xyz = (x: number, y: number) =>
    at({ mode: PdfZoomMode.XYZ, params: { x, y, zoom: 0 } });

  it.each([
    ["a point", xyz(150, 600), { x: 100, y: 200 }],
    ["a point off the page", xyz(0, 9000), { x: 0, y: 0 }],
    ["a point with no height", xyz(150, 0), undefined],
    [
      "a height",
      at({ mode: PdfZoomMode.FitHorizontal }, [600]),
      { x: 0, y: 200 },
    ],
    [
      "a rectangle",
      at({ mode: PdfZoomMode.FitRectangle }, [60, 300, 200, 600]),
      { x: 0, y: 200 },
    ],
    ["the whole page", at({ mode: PdfZoomMode.FitPage }), undefined],
  ])("%s", (_, destination, expected) => {
    expect(placeOnPage(destination, page)).toEqual(expected);
  });
});
