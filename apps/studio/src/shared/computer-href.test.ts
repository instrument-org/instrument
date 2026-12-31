import { describe, expect, it } from "vitest";

import {
  fileHref,
  folderHref,
  movedFilesAddress,
  walkedToPlace,
} from "./computer-href";
import { pathAfterMove } from "./window/host-path";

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

  it.each([
    ["#page=4", "&page=4"],
    ["#view=fit&page=12", "&page=12"],
    ["#page=0", ""],
    ["#notes", ""],
  ])("opens a PDF at the page %s names", (place, at) => {
    const pdf = "/Users/mac-user/Lease.PDF";
    expect(fileHref(pdf, { place })).toBe(`${fileHref(pdf)}${at}`);
  });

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
    [
      "goes to another page of a PDF",
      fileHref("/Users/mac-user/a.pdf", { page: 5 }),
      `${settled}&page=2`,
      `${settled}&page=5`,
    ],
  ])("%s", (_case, asked, shown, walked) => {
    expect(walkedToPlace(asked, shown)).toBe(walked);
  });
});

describe("movedFilesAddress", () => {
  const home = "/Users/mac-user";
  const garden = `${home}/Instrument/Projects/Garden`;
  const yard = `${home}/Instrument/Projects/Yard 2`;
  const moved = (address: string, to = yard) =>
    movedFilesAddress(
      address,
      (hostPath) => pathAfterMove(hostPath, { from: garden, to }),
      home,
    );

  it("follows a folder it stands in below its root, and what is selected there", () => {
    expect(
      moved(
        folderHref("~", {
          path: "Instrument/Projects/Garden/2026/",
          select: "Instrument/Projects/Garden/2026/beds.md",
        }),
      ),
    ).toBe(
      folderHref("~", {
        path: "Instrument/Projects/Yard 2/2026/",
        select: "Instrument/Projects/Yard 2/2026/beds.md",
      }),
    );
  });

  it("follows a folder only selected", () => {
    expect(
      moved(folderHref(`${home}/Instrument/Projects`, { select: "Garden/" })),
    ).toBe(folderHref(`${home}/Instrument/Projects`, { select: "Yard 2/" }));
  });

  it("stands in the folder itself once it is gone from under the root", () => {
    expect(
      moved(
        folderHref(`${home}/Instrument`, {
          path: "Projects/Garden/",
          select: "Projects/Garden/beds.md",
        }),
        "/Volumes/Archive/Garden",
      ),
    ).toBe(folderHref("/Volumes/Archive/Garden", { select: "beds.md" }));
  });

  it("leaves an address naming nothing that moved as it was written", () => {
    const address = `/files?path=Projects//Other/&root=${home}/Instrument`;
    expect(moved(address)).toBe(address);
  });
});
