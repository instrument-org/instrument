import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import {
  filesUnlikeFeed,
  MAC_FEED_FOLDER,
  mergeMacFeedFiles,
} from "./merge-mac-feeds";

const feed = (version: string, zip: string, dmg: string) => `version: ${version}
files:
  - url: ${zip}
    sha512: ${zip}-sha
    size: 2
  - url: ${dmg}
    sha512: ${dmg}-sha
    size: 3
  - url: ${dmg}
    sha512: ${dmg}-sha
    size: 3
path: ${zip}
sha512: ${zip}-sha
releaseDate: '2026-10-30T17:22:25.326Z'
`;

const arm64 = (version: string) =>
  feed(
    version,
    `Instrument-${version}-arm64-mac.zip`,
    `Instrument-mac-${version}-arm64.dmg`,
  );
const x64 = (version: string) =>
  feed(
    version,
    `Instrument-${version}-mac.zip`,
    `Instrument-mac-${version}-x64.dmg`,
  );

const parseFeed = (text: string) => parse(text) as never;
const merge = (texts: Record<string, string>) =>
  mergeMacFeedFiles(texts, parseFeed);

describe("mergeMacFeedFiles", () => {
  it("lists both legs' files under each channel, arm64 first", () => {
    const out = merge({
      "alpha-mac.arm64.yml": arm64("2.0.0-beta.120"),
      "alpha-mac.x64.yml": x64("2.0.0-beta.120"),
      "beta-mac.arm64.yml": arm64("2.0.0-beta.120"),
      "beta-mac.x64.yml": x64("2.0.0-beta.120"),
      "latest-linux.yml": "version: 2.0.0-beta.120\n",
    });
    expect(Object.keys(out.feeds)).toEqual(["alpha-mac.yml", "beta-mac.yml"]);
    expect(out.feeds["alpha-mac.yml"]).toBe(out.feeds["beta-mac.yml"]);
    // Read back as YAML, as electron-updater does, with every type kept.
    expect(parse(out.feeds["beta-mac.yml"] ?? "")).toMatchInlineSnapshot(`
      {
        "files": [
          {
            "sha512": "Instrument-2.0.0-beta.120-arm64-mac.zip-sha",
            "size": 2,
            "url": "Instrument-2.0.0-beta.120-arm64-mac.zip",
          },
          {
            "sha512": "Instrument-mac-2.0.0-beta.120-arm64.dmg-sha",
            "size": 3,
            "url": "Instrument-mac-2.0.0-beta.120-arm64.dmg",
          },
          {
            "sha512": "Instrument-2.0.0-beta.120-mac.zip-sha",
            "size": 2,
            "url": "Instrument-2.0.0-beta.120-mac.zip",
          },
          {
            "sha512": "Instrument-mac-2.0.0-beta.120-x64.dmg-sha",
            "size": 3,
            "url": "Instrument-mac-2.0.0-beta.120-x64.dmg",
          },
        ],
        "path": "Instrument-2.0.0-beta.120-arm64-mac.zip",
        "releaseDate": "2026-10-30T17:22:25.326Z",
        "sha512": "Instrument-2.0.0-beta.120-arm64-mac.zip-sha",
        "version": "2.0.0-beta.120",
      }
    `);
  });

  it("names every file the feeds list, and no feed for pinned Intel installs", () => {
    const out = merge({
      "latest-mac.arm64.yml": arm64("3.0.0"),
      "latest-mac.x64.yml": x64("3.0.0"),
    });
    expect(Object.keys(out.feeds)).toEqual(["latest-mac.yml"]);
    expect(out.files).toEqual([
      "Instrument-3.0.0-arm64-mac.zip",
      "Instrument-mac-3.0.0-arm64.dmg",
      "Instrument-3.0.0-mac.zip",
      "Instrument-mac-3.0.0-x64.dmg",
    ]);
  });

  it("puts the feeds in the bucket's Mac folder", () => {
    expect(MAC_FEED_FOLDER).toBe("mac");
  });

  it.each([
    [
      "the x64 leg is missing",
      { "beta-mac.arm64.yml": arm64("2.0.0-beta.120") },
      "beta: the x64 leg wrote no manifest",
    ],
    [
      "the arm64 leg is missing",
      { "latest-mac.x64.yml": x64("2.0.0") },
      "latest: the arm64 leg wrote no manifest",
    ],
    ["no leg wrote any", {}, "No Mac update manifests found"],
    [
      "the versions differ",
      {
        "beta-mac.arm64.yml": arm64("2.0.0-beta.120"),
        "beta-mac.x64.yml": x64("2.0.0-beta.119"),
      },
      "beta: the arm64 leg built 2.0.0-beta.120 and the x64 leg 2.0.0-beta.119",
    ],
    [
      "the x64 leg's files read as arm64",
      {
        "beta-mac.arm64.yml": arm64("2.0.0-beta.120"),
        "beta-mac.x64.yml": arm64("2.0.0-beta.120"),
      },
      "beta: x64 leg file Instrument-2.0.0-beta.120-arm64-mac.zip reads as arm64",
    ],
    [
      "a file is not a bare name",
      {
        "beta-mac.arm64.yml": arm64("2.0.0-beta.120"),
        "beta-mac.x64.yml": feed(
          "2.0.0-beta.120",
          "x64/Instrument-2.0.0-beta.120-mac.zip",
          "Instrument-mac-2.0.0-beta.120-x64.dmg",
        ),
      },
      "beta: x64/Instrument-2.0.0-beta.120-mac.zip is not a bare file name",
    ],
    [
      "the arm64 leg's files do not read as arm64",
      {
        "beta-mac.arm64.yml": x64("2.0.0-beta.120"),
        "beta-mac.x64.yml": x64("2.0.0-beta.120"),
      },
      'beta: no arm64 leg file has "arm64" in its URL',
    ],
  ])("fails when %s", (_, texts, message) => {
    expect(() => merge(texts)).toThrow(message);
  });
});

describe("filesUnlikeFeed", () => {
  it("names the file whose bytes the feed's hash doesn't describe", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-feeds-"));
    try {
      fs.writeFileSync(path.join(dir, "app.dmg"), "dmg");
      fs.writeFileSync(path.join(dir, "app.zip"), "rewritten zip");
      const sha512 = (text: string) =>
        createHash("sha512").update(text).digest("base64");
      expect(
        filesUnlikeFeed(dir, {
          files: [
            { sha512: sha512("dmg"), url: "app.dmg" },
            { sha512: sha512("zip"), url: "app.zip" },
          ],
          version: "1.0.0",
        }),
      ).toEqual(["app.zip"]);
    } finally {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  });
});
