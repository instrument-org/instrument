import { describe, expect, it } from "vitest";

import { displayP3Profile } from "../../test/helpers/display-p3-profile";
import { srgbConversionOf } from "./srgb";

const unpacked = (color: number) => [
  color >>> 16,
  (color >>> 8) & 0xff,
  color & 0xff,
];

describe("srgbConversionOf", () => {
  it("converts Display P3 to sRGB as Chromium's own decoder does", () => {
    const toSrgb = srgbConversionOf(displayP3Profile());

    // What Electron's nativeImage decoded each P3 color in a tagged PNG as.
    // The first four are what the guest captured a page's rgb(0, 128, 128),
    // red, rgb(200, 100, 50) and gray as; P3's rgb(0, 128, 128) is a deeper
    // teal than sRGB's.
    expect(
      [
        [55, 126, 127],
        [234, 51, 35],
        [187, 105, 62],
        [128, 128, 128],
        [0, 128, 128],
      ].map(([red = 0, green = 0, blue = 0]) =>
        unpacked(toSrgb?.(red, green, blue) ?? -1),
      ),
    ).toEqual([
      [0, 128, 128],
      [255, 0, 0],
      [200, 100, 50],
      [128, 128, 128],
      [0, 130, 129],
    ]);
  });

  it("reads no conversion from a profile without primaries and curves", () => {
    const profile = displayP3Profile();
    // The tag table's first entry, rXYZ, renamed to a tag nothing reads.
    profile.write("A2B0", 132, "latin1");

    expect(srgbConversionOf(profile)).toBeUndefined();
  });

  it("reads no conversion from a gamma curve that ends before its gamma", () => {
    const profile = displayP3Profile();
    // The red curve, the fourth tag, as a `curv` of one value and no room
    // for it.
    const entry = 132 + 3 * 12;
    const curve = profile.readUInt32BE(entry + 4);
    profile.writeUInt32BE(12, entry + 8);
    profile.write("curv", curve, "latin1");
    profile.writeUInt32BE(1, curve + 8);

    expect(srgbConversionOf(profile)).toBeUndefined();
  });
});
