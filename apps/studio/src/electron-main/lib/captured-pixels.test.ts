import { expect, it } from "vitest";

import { capturedPixels } from "./captured-pixels";

// Points as Electron rounds them from a capture's pixels at each scale.
it.each([
  { height: 301, scale: 1, width: 401 },
  { height: 602, scale: 2, width: 802 },
  { height: 377, scale: 1.25, width: 501 },
  { height: 451, scale: 1.5, width: 601 },
])("reads $width by $height pixels at scale $scale", (pixels) => {
  const { height, scale, width } = pixels;
  expect(
    capturedPixels({
      getScaleFactors: () => [scale],
      getSize: () => ({
        height: Math.floor(height / scale),
        width: Math.floor(width / scale),
      }),
      toBitmap: () => Buffer.alloc(width * height * 4),
    }),
  ).toMatchObject({ height, width });
});
