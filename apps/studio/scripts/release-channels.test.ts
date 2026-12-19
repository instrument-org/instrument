import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  compareVersions,
  feedFiles,
  feedVersion,
  keep,
  newerServed,
  restore,
} from "./release-channels";

describe("compareVersions", () => {
  it.each([
    ["2.1.0-beta.4", "2.0.11", 1],
    ["2.0.11", "2.0.11-beta.0", 1],
    ["2.0.10", "2.0.11", -1],
    ["2.0.11-beta.10", "2.0.11-beta.9", 1],
    ["2.1.0-alpha.1", "2.1.0-beta.0", -1],
    ["2.0.11", "2.0.11", 0],
  ])("%s against %s", (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
  });
});

describe("feedVersion", () => {
  it.each([
    ["version: 2.1.0-beta.4\nfiles:\n  - url: x.exe\n", "2.1.0-beta.4"],
    ['{\n  "version": "2.0.10",\n  "files": []\n}', "2.0.10"],
    [
      '{"Assets":[{"Version":"2.1.0-beta.3"},{"Version":"2.1.0-beta.4"},{"Version":"2.0.9"}]}',
      "2.1.0-beta.4",
    ],
  ])("reads %j", (text, version) => {
    expect(feedVersion(text)).toBe(version);
  });
});

describe("newerServed", () => {
  it("keeps a stable off a channel serving a newer beta", () => {
    expect(newerServed("2.0.11", "version: 2.1.0-beta.4\n")).toBe(
      "2.1.0-beta.4",
    );
  });

  it("releases on a channel serving an older version or none", () => {
    expect(newerServed("2.0.11", "version: 2.0.11-beta.2\n")).toBeUndefined();
    expect(newerServed("2.0.11", undefined)).toBeUndefined();
  });
});

/** A folder of releases, or of feeds, holding `files` by their paths. */
function folderOf(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "release-channels-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const velopackFeed = (...versions: string[]) =>
  JSON.stringify({
    Assets: versions.map((version) => ({
      FileName: `App-${version}-latest-full.nupkg`,
      Version: version,
    })),
  });

describe("feedFiles", () => {
  it.each([
    [
      "latest-linux.yml",
      "version: 3.1.5\nfiles:\n  - url: App-3.1.5.AppImage\n    size: 1\npath: App-3.1.5.AppImage\n",
      ["App-3.1.5.AppImage"],
    ],
    [
      "mac/latest-mac.yml",
      '{"version":"3.1.5","files":[{"url":"App-3.1.5-mac.zip"},{"url":"App-3.1.5.dmg"}],"path":"App-3.1.5-mac.zip"}',
      ["mac/App-3.1.5-mac.zip", "mac/App-3.1.5.dmg"],
    ],
    [
      "velopack/releases.latest.json",
      velopackFeed("3.1.4", "3.1.5"),
      [
        "velopack/App-3.1.4-latest-full.nupkg",
        "velopack/App-3.1.5-latest-full.nupkg",
      ],
    ],
  ])("names what %s points to", (name, text, files) => {
    expect(feedFiles(name, text).toSorted()).toEqual(files);
  });
});

describe("keep", () => {
  it("copies the live feeds a release replaces, and none that already serves it", async () => {
    const artifacts = folderOf({
      "beta.yml": "version: 3.1.6\n",
      "latest.yml": "version: 3.1.6\n",
      "mac/latest-mac.yml": '{"version":"3.1.6"}',
      "velopack/releases.latest.json": velopackFeed("3.1.5", "3.1.6"),
    });
    const live = folderOf({
      "latest.yml": "version: 3.1.5\n",
      // Published already, by an earlier try at this release.
      "mac/latest-mac.yml": '{"version":"3.1.6"}',
      "velopack/releases.latest.json": velopackFeed("3.1.4", "3.1.5"),
    });
    const out = path.join(folderOf({}), "replaced");

    expect(await keep(artifacts, "3.1.6", out, live)).toEqual([
      "latest.yml",
      "velopack/releases.latest.json",
    ]);
    expect(readFileSync(path.join(out, "latest.yml"), "utf8")).toBe(
      "version: 3.1.5\n",
    );
    expect(existsSync(path.join(out, "mac"))).toBe(false);
  });
});

describe("restore", () => {
  it("puts back the feeds still serving the release and leaves one a later release wrote", async () => {
    const kept = folderOf({
      "beta.yml": "version: 3.1.5\nfiles:\n  - url: App-3.1.5.exe\n",
      "latest.yml": "version: 3.1.5\nfiles:\n  - url: App-3.1.5.exe\n",
    });
    const live = folderOf({
      "App-3.1.5.exe": "",
      "beta.yml": "version: 3.2.0-beta.1\n",
      "latest.yml": "version: 3.1.6\n",
    });

    expect(await restore(kept, "3.1.6", live)).toEqual([
      { name: "latest.yml", to: "3.1.5" },
    ]);
    expect(readdirSync(kept)).toEqual(["latest.yml"]);
  });

  it("refuses a feed naming a file the bucket no longer has", async () => {
    const kept = folderOf({
      "velopack/releases.latest.json": velopackFeed("3.1.4", "3.1.5"),
    });
    const live = folderOf({
      "velopack/App-3.1.5-latest-full.nupkg": "",
      "velopack/releases.latest.json": velopackFeed("3.1.5", "3.1.6"),
    });

    await expect(restore(kept, "3.1.6", live)).rejects.toThrow(
      "velopack/App-3.1.4-latest-full.nupkg",
    );
  });
});
