import { describe, expect, it } from "vitest";

import { compareDownloads } from "./check-download-sizes";

describe("compareDownloads", () => {
  it("pairs each installer with the last release's and leaves a missing one unmeasured", () => {
    const rows = compareDownloads(
      {
        files: [
          { name: "Instrument-mac-3.1.2-beta.4-arm64.dmg", size: 200 },
          { name: "Instrument-win-3.1.2-beta.4-x64-Setup.exe", size: 400 },
          { name: "Instrument-linux-3.1.2-beta.4-x86_64.AppImage", size: 300 },
          { name: "sourcemaps-v3.1.2-beta.4-macos-arm64.tar.gz", size: 35 },
        ],
        tag: "v3.1.2-beta.4",
      },
      {
        files: [
          { name: "Instrument-mac-3.1.2-arm64.dmg", size: 250 },
          { name: "Instrument-latest-Setup.exe", size: 400 },
        ],
        tag: "v3.1.2",
      },
    );

    expect(rows.map((row) => [row.name, row.growth])).toEqual([
      ["Instrument-mac-3.1.2-arm64.dmg", 0.25],
      ["Instrument-win-3.1.2-x64-Setup.exe", 0],
      ["Instrument-linux-3.1.2-x86_64.AppImage", undefined],
    ]);
  });
});
