import { describe, expect, it } from "vitest";

import {
  hasPreviewRoom,
  PREVIEW_FOLDER_MIN_PX,
  previewBounds,
} from "./files-preview";

describe("hasPreviewRoom", () => {
  it.each([
    ["list", PREVIEW_FOLDER_MIN_PX, true],
    ["list", PREVIEW_FOLDER_MIN_PX - 1, false],
    ["list", undefined, false],
    ["columns", 2000, false],
    ["table", 2000, false],
    ["icons", 2000, false],
  ] as const)("%s at %s px: %s", (view, width, expected) => {
    expect(hasPreviewRoom(view, width)).toBe(expected);
  });
});

describe("previewBounds", () => {
  it("leaves the rows their narrowest and lets go under the minimum", () => {
    expect(previewBounds(1200)).toMatchInlineSnapshot(`
      {
        "collapse": 240,
        "initial": 440,
        "max": 900,
        "min": 340,
      }
    `);
    expect(previewBounds(PREVIEW_FOLDER_MIN_PX).max).toBe(
      previewBounds(PREVIEW_FOLDER_MIN_PX).min,
    );
  });
});
