import { describe, expect, it } from "vitest";

import { fileHref, walkedToPlace } from "./computer-href";

const PAGE = "/Users/mac-user/wireframes/x.html";

describe("fileHref", () => {
  it.each([
    ["a page's file", PAGE, "?frame=2", "&place=%3Fframe%3D2"],
    ["a fragment", PAGE, "#notes", "&place=%23notes"],
    ["a file that is no page", "/Users/mac-user/plan.md", "?frame=2", ""],
    ["a place that is no query or fragment", PAGE, "/../a", ""],
  ])(
    "puts the place in %s in the address only where it means something",
    (_case, hostPath, place, written) => {
      expect(fileHref(hostPath, { place })).toBe(
        `${fileHref(hostPath)}${written}`,
      );
    },
  );

  it("names the moment a video starts at", () => {
    expect(fileHref("/Users/mac-user/clip.mp4", { time: 12.5 })).toBe(
      `${fileHref("/Users/mac-user/clip.mp4")}&time=12.5`,
    );
  });
});

describe("walkedToPlace", () => {
  // A tab whose folder beside the file was settled in a layout of its own.
  const settled = `/files?file=${encodeURIComponent(PAGE)}&path=&root=%2FUsers%2Fmac-user%2Fwireframes&select=x.html&tree=%2FUsers%2Fmac-user%2Fwireframes&view=columns`;

  it.each([
    [
      "goes to the place asked, its folder as it was",
      fileHref(PAGE, { place: "?frame=2" }),
      settled,
      `${settled}&place=%3Fframe%3D2`,
    ],
    [
      "moves from one place to another",
      fileHref(PAGE, { place: "#notes" }),
      `${settled}&place=%3Fframe%3D2`,
      `${settled}&place=%23notes`,
    ],
    [
      "stays at the place it is already at",
      fileHref(PAGE, { place: "?frame=2" }),
      `${settled}&place=%3Fframe%3D2`,
      undefined,
    ],
    ["asks nothing with no place", fileHref(PAGE), settled, undefined],
  ])("%s", (_case, asked, shown, walked) => {
    expect(walkedToPlace(asked, shown)).toBe(walked);
  });
});
