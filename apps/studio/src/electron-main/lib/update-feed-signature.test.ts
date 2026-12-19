import {
  type AppUpdater,
  AppImageUpdater,
  DebUpdater,
  PacmanUpdater,
  RpmUpdater,
} from "electron-updater";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

import { signFeed } from "../../../scripts/sign-linux-feeds";
import {
  canonicalFeed,
  feedShapeProblem,
  feedSignatureProblem,
  requireSignedFeed,
  type UpdateFeed,
} from "./update-feed-signature";

// Made for this run: the real private key is in the release workflow alone.
const [current, spare, stranger] = [1, 2, 3].map(
  () => generateKeyPairSync("ed25519").privateKey,
) as [KeyObject, KeyObject, KeyObject];
const spki = (key: KeyObject) =>
  createPublicKey(key)
    .export({ format: "der", type: "spki" })
    .toString("base64");

const trusted = [spki(current), spki(spare)];

const PACKAGE = "the package";
const sha512 = createHash("sha512").update(PACKAGE).digest("base64");

/** A feed as electron-builder writes one, for an app on 1.0.0. */
const feedText = (version = "2.0.0") => `version: ${version}
files:
${["AppImage", "deb", "deb", "rpm", "pacman"]
  .map(
    (extension) =>
      `  - url: Instrument-linux-${version}.${extension}\n    sha512: ${sha512}\n    size: 11\n`,
  )
  .join("")}path: Instrument-linux-${version}.AppImage
sha512: ${sha512}
releaseDate: '2026-12-16T19:23:09.642Z'
`;

const signed = (text: string, ...privateKeys: KeyObject[]) =>
  signFeed({
    parse,
    privateKeys,
    publicKeys: privateKeys.map(spki),
    text,
  });

describe("canonicalFeed", () => {
  // The bytes electron-builder signs, which installed builds check too.
  it("writes electron-builder's EBUM1 payload", () => {
    expect(
      canonicalFeed({
        allowCatalogSignature: true,
        files: [
          { blockMapUrl: "b.blockmap", sha512: "h2", size: 2, url: "b.exe" },
          { sha512: "h1", url: 'a".exe' },
        ],
        packages: {
          x64: {
            blockMapSize: 1,
            isAdminRightsRequired: true,
            path: "p.7z",
            sha512: "h3",
            size: 3,
          },
        },
        stagingPercentage: 25,
        version: "1.2.3",
      }),
    ).toBe(
      [
        "EBUM1",
        'version:"1.2.3"',
        "staging:25",
        "minimumSystemVersion:",
        "allowCatalogSignature:true",
        'file:"a\\".exe"\t"h1"\t',
        'file:"b.exe"\t"h2"\t2\t"b.blockmap"',
        'package:"x64"\t"p.7z"\t"h3"\t3\t1\t1',
      ].join("\n"),
    );
  });
});

describe("feedSignatureProblem", () => {
  const problemOf = (text: string) =>
    feedSignatureProblem(parse(text) as UpdateFeed, trusted);

  it("accepts a feed signed by the key in use, the spare, or either among others", () => {
    expect(problemOf(signed(feedText(), current))).toBeUndefined();
    expect(problemOf(signed(feedText(), spare))).toBeUndefined();
    expect(problemOf(signed(feedText(), stranger, spare))).toBeUndefined();
  });

  it.each([
    ["no signature", feedText()],
    ["a signature by another key", signed(feedText(), stranger)],
    [
      "a checksum changed after signing",
      signed(feedText(), current).replace(
        sha512,
        createHash("sha512").update("planted").digest("base64"),
      ),
    ],
    [
      "a version changed after signing",
      signed(feedText(), current).replace("version: 2.0.0", "version: 9.0.0"),
    ],
  ])("refuses %s", (_, text) => {
    expect(problemOf(text)).toBeDefined();
  });
});

describe("feedShapeProblem", () => {
  // electron-updater downloads the top-level `path`, which no signature
  // covers, when `files` is empty.
  it.each([{ files: [] }, { files: undefined }, { version: 2 }])(
    "refuses %j",
    (change) => {
      expect(
        feedShapeProblem({
          files: [{ sha512, url: "a.deb" }],
          version: "2.0.0",
          ...change,
        }),
      ).toBeDefined();
    },
  );
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-update-feed-"));
afterAll(() => {
  fs.rmSync(root, { force: true, recursive: true });
  vi.unstubAllEnvs();
});

type UpdaterClass =
  | typeof AppImageUpdater
  | typeof DebUpdater
  | typeof PacmanUpdater
  | typeof RpmUpdater;

/**
 * One of electron-updater's own updaters, for an app on 1.0.0 reading `text`
 * as its feed, with the network stood in for. Its cache survives in `cache`,
 * as it does between launches.
 */
async function check(
  Updater: UpdaterClass,
  text: string,
  { cache = fs.mkdtempSync(path.join(root, "cache-")), checksFeed = true } = {},
) {
  const config = path.join(cache, "app-update.yml");
  fs.writeFileSync(config, "updaterCacheDirName: updater\n");
  const updater: AppUpdater = new Updater(null, {
    appUpdateConfigPath: config,
    baseCachePath: cache,
    isPackaged: true,
    name: "Instrument",
    onQuit: () => {},
    quit: () => {},
    relaunch: () => {},
    userDataPath: cache,
    version: "1.0.0",
    whenReady: () => Promise.resolve(),
  });
  const downloads: string[] = [];
  Object.assign(updater, {
    httpExecutor: {
      download: (url: URL, file: string) => {
        downloads.push(path.posix.extname(url.pathname));
        return fs.promises.writeFile(file, PACKAGE);
      },
      request: () => Promise.resolve(text),
    },
  });
  updater.logger = null;
  updater.disableDifferentialDownload = true;
  // As update.ts sets it: through the feed, since the `channel` setter would
  // allow a downgrade.
  updater.setFeedURL({
    channel: "beta",
    provider: "generic",
    url: "https://feed.invalid",
  });
  updater.on("error", () => {});
  const staged: string[] = [];
  updater.on("update-downloaded", (event) => staged.push(event.version));
  if (checksFeed) {
    requireSignedFeed(updater, {
      log: { error: vi.fn(), warn: vi.fn() },
      publicKeys: trusted,
    });
  }
  let refused: unknown;
  try {
    await (
      await updater.checkForUpdates()
    )?.downloadPromise;
  } catch (error) {
    refused = error;
  }
  return { cache, downloads, refused, staged };
}

describe.each([
  ["AppImage", AppImageUpdater],
  ["deb", DebUpdater],
  ["rpm", RpmUpdater],
  ["pacman", PacmanUpdater],
] as const)("electron-updater's %s updater", (extension, Updater) => {
  vi.stubEnv("APPIMAGE", path.join(root, "Instrument.AppImage"));

  it("downloads from a signed feed, with the check and, as in builds before it, without", async () => {
    const text = signed(feedText(), current);

    for (const checksFeed of [true, false]) {
      expect(await check(Updater, text, { checksFeed })).toMatchObject({
        downloads: [`.${extension}`],
        refused: undefined,
        staged: ["2.0.0"],
      });
    }
  });

  it("downloads nothing from a feed without a trusted signature", async () => {
    for (const text of [feedText(), signed(feedText(), stranger)]) {
      const result = await check(Updater, text);
      expect(result).toMatchObject({ downloads: [], staged: [] });
      expect(result.refused).toBeInstanceOf(Error);
    }
  });

  it("stages what an earlier launch downloaded only from a signed feed", async () => {
    const { cache } = await check(Updater, feedText(), { checksFeed: false });

    expect(await check(Updater, feedText(), { cache })).toMatchObject({
      downloads: [],
      staged: [],
    });
    expect(
      await check(Updater, signed(feedText(), current), { cache }),
    ).toMatchObject({ downloads: [], staged: ["2.0.0"] });
  });
});

it("does not go back to an older release whose signed feed is served again", async () => {
  expect(
    await check(DebUpdater, signed(feedText("0.9.0"), current)),
  ).toMatchObject({ downloads: [], refused: undefined, staged: [] });
});
