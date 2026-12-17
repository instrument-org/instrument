/**
 * Decides which update feeds (`*.yml`, `mac/*.yml`,
 * `velopack/releases.*.json`) a release writes, keeps the ones it replaces,
 * and picks the ones to put back when a release is withdrawn.
 * Dependency-free so a workflow runs it with Node alone.
 *
 *   node release-channels.ts prune <dir> --version <v> [--base <url>]
 *
 * Keeps a release off any channel that already serves a newer version. A
 * stable release goes out on every channel (electron-builder's
 * `generateUpdatesFilesForAllChannels`, and `channelsFor` in
 * velopack-pack.ts), and one is often cut from a commit behind the betas:
 * without this check its feeds would point the beta and alpha channels back
 * at it, and Velopack refuses to pack a version below a channel's latest.
 * Deletes from `<dir>` every feed whose live copy under `<base>` names a
 * newer version than `<v>`, so the publish job leaves that feed as it is.
 *
 *   node release-channels.ts keep <dir> --version <v> --out <dir> [--base <url>]
 *
 * Copies into `--out` the live copy of every feed in `<dir>`, which is what
 * publishing `<v>` replaces. A feed already serving `<v>` is passed over, so
 * publishing a version twice keeps what the first time replaced.
 *
 *   node release-channels.ts restore <dir> --version <v> [--base <url>]
 *
 * `<dir>` holds what `keep` kept for `<v>`. Deletes from it every feed whose
 * live copy no longer serves `<v>` (a later release wrote it), prints where
 * each one left goes back to, and fails when none is left or when a file one
 * of them names is no longer under `<base>`.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { RELEASES_BUCKET_URL } from "../../../packages/shared/src/constants.ts";
import { MAC_FEED_FOLDER } from "./merge-mac-feeds.ts";

/** Semver precedence of two `x.y.z[-pre]` versions: negative when `a` is lower. */
export function compareVersions(a: string, b: string): number {
  const [coreA, preA] = splitVersion(a);
  const [coreB, preB] = splitVersion(b);
  const numsA = coreA.split(".").map(Number);
  const numsB = coreB.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (numsA[i] ?? 0) - (numsB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (preA === undefined || preB === undefined) {
    return (preA === undefined ? 1 : 0) - (preB === undefined ? 1 : 0);
  }
  const partsA = preA.split(".");
  const partsB = preB.split(".");
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const x = partsA[i];
    const y = partsB[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const numeric = /^\d+$/;
    if (numeric.test(x) && numeric.test(y)) return Number(x) - Number(y);
    if (numeric.test(x)) return -1;
    if (numeric.test(y)) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

function splitVersion(version: string): [string, string | undefined] {
  const dash = version.indexOf("-");
  return dash === -1
    ? [version, undefined]
    : [version.slice(0, dash), version.slice(dash + 1)];
}

/**
 * The version an update feed serves: electron-builder's YAML (`version:`),
 * the JSON the Mac feeds are merged into, or Velopack's `releases.<channel>.json`
 * (the highest of its `Assets`).
 */
export function feedVersion(text: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) {
      if ("version" in parsed && typeof parsed.version === "string") {
        return parsed.version;
      }
      if ("Assets" in parsed && Array.isArray(parsed.Assets)) {
        const versions = parsed.Assets.flatMap((asset: unknown) =>
          typeof asset === "object" &&
          asset !== null &&
          "Version" in asset &&
          typeof asset.Version === "string"
            ? [asset.Version]
            : [],
        );
        return versions.sort(compareVersions).at(-1);
      }
    }
  } catch {
    // Not JSON: electron-builder's YAML.
  }
  return /^version:\s*["']?([^"'\s]+)/m.exec(text)?.[1];
}

/** The version the live feed `live` serves, when newer than `version`. */
export function newerServed(version: string, live: string | undefined) {
  const served = live === undefined ? undefined : feedVersion(live);
  return served !== undefined && compareVersions(served, version) > 0
    ? served
    : undefined;
}

/**
 * A feed file's live text, from a URL or a folder of releases; undefined when
 * there is none yet. Any other failure throws, since guessing would either
 * lower a channel or leave one behind.
 */
export async function readFeedFile(base: string, name: string) {
  if (!/^https?:\/\//i.test(base)) {
    const file = path.join(base, name);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  }
  const response = await fetch(`${base}/${name}`, { cache: "no-store" });
  if (response.status === 404) return undefined;
  if (!response.ok) {
    throw new Error(`${base}/${name}: ${response.status}`);
  }
  return response.text();
}

/** The feeds in `<dir>/<folder>` whose names `pattern` matches, by path. */
function feedsIn(dir: string, folder: string, pattern: RegExp) {
  return existsSync(path.join(dir, folder))
    ? readdirSync(path.join(dir, folder))
        .filter((name) => pattern.test(name))
        .map((name) => `${folder}/${name}`)
    : [];
}

/** Every update feed in `dir`, by its path in the bucket. */
function feedsOf(dir: string) {
  return [
    ...readdirSync(dir).filter((name) => name.endsWith(".yml")),
    ...feedsIn(dir, MAC_FEED_FOLDER, /\.yml$/),
    ...feedsIn(dir, "velopack", /^releases\..+\.json$/),
  ];
}

/**
 * The files a feed names, by their paths in the bucket: a feed names them
 * relative to its own folder.
 */
export function feedFiles(name: string, text: string): string[] {
  const folder = name.slice(0, name.lastIndexOf("/") + 1);
  const named = new Set<string>();
  try {
    const parsed: unknown = JSON.parse(text);
    // The feed itself, for the Mac feeds' own `path`, then each entry of
    // its `files` or of Velopack's `Assets`.
    const entries: unknown[] = [parsed];
    if (typeof parsed === "object" && parsed !== null) {
      for (const key of ["Assets", "files"]) {
        const list: unknown = Reflect.get(parsed, key);
        if (Array.isArray(list)) {
          list.forEach((entry: unknown) => entries.push(entry));
        }
      }
    }
    for (const entry of entries) {
      if (typeof entry !== "object" || entry === null) continue;
      for (const key of ["FileName", "url", "path"]) {
        const value: unknown = Reflect.get(entry, key);
        if (typeof value === "string") named.add(value);
      }
    }
  } catch {
    // Not JSON: electron-builder's YAML.
    for (const match of text.matchAll(
      /^\s*(?:-\s+)?(?:url|path):\s*["']?([^"'\s]+)/gm,
    )) {
      if (match[1] !== undefined) named.add(match[1]);
    }
  }
  return [...named].map((file) => `${folder}${file}`);
}

/** Whether `name` is under `base`, a URL or a folder of releases. */
async function isServed(base: string, name: string) {
  if (!/^https?:\/\//i.test(base)) {
    return existsSync(path.join(base, name));
  }
  const response = await fetch(`${base}/${name}`, {
    cache: "no-store",
    method: "HEAD",
  });
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(`${base}/${name}: ${response.status}`);
  }
  return true;
}

/** The feeds `keep` wrote to `out`, by their paths in the bucket. */
export async function keep(
  dir: string,
  version: string,
  out: string,
  base: string,
) {
  mkdirSync(out, { recursive: true });
  const kept: string[] = [];
  for (const name of feedsOf(dir)) {
    const live = await readFeedFile(base, name);
    const served = live === undefined ? undefined : feedVersion(live);
    if (live === undefined || served === undefined || served === version) {
      continue;
    }
    mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
    writeFileSync(path.join(out, name), live);
    kept.push(name);
    console.log(`Kept ${name} at ${served}`);
  }
  return kept;
}

/**
 * The feeds left in `dir` to put back, each with the version it goes back
 * to. Throws when a file one of them names is not under `base`: a feed
 * pointing at a file that is gone fails every update it offers.
 */
export async function restore(dir: string, version: string, base: string) {
  const back: { name: string; to: string }[] = [];
  for (const name of feedsOf(dir)) {
    const kept = readFileSync(path.join(dir, name), "utf8");
    const live = await readFeedFile(base, name);
    const served = live === undefined ? undefined : feedVersion(live);
    const to = feedVersion(kept);
    if (served !== version || to === undefined) {
      rmSync(path.join(dir, name));
      console.log(
        `::notice::Leaving ${name} at ${served ?? "nothing"}: it no longer serves ${version}`,
      );
      continue;
    }
    for (const file of feedFiles(name, kept)) {
      if (!(await isServed(base, file))) {
        throw new Error(
          `${name} at ${to} names ${file}, which is no longer in the bucket`,
        );
      }
    }
    back.push({ name, to });
    console.log(`${name}: ${version} goes back to ${to}`);
  }
  return back;
}

async function prune(dir: string, version: string, base: string) {
  for (const name of feedsOf(dir)) {
    const served = newerServed(version, await readFeedFile(base, name));
    if (served !== undefined) {
      rmSync(path.join(dir, name));
      console.log(
        `::notice::Leaving ${name} at ${served}, newer than ${version}`,
      );
    }
  }
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: "string" },
      out: { type: "string" },
      version: { type: "string" },
    },
  });
  const [command, dir] = positionals;
  const base = values.base ?? RELEASES_BUCKET_URL;
  if (command === "prune" && dir && values.version) {
    await prune(dir, values.version, base);
  } else if (command === "keep" && dir && values.version && values.out) {
    await keep(dir, values.version, values.out, base);
  } else if (command === "restore" && dir && values.version) {
    const back = await restore(dir, values.version, base);
    if (back.length === 0) {
      console.error(
        `No feed kept for ${values.version} still serves it, so there is nothing to put back.`,
      );
      process.exit(1);
    }
  } else {
    console.error(
      [
        "usage: release-channels.ts prune <dir> --version <v> [--base <url>]",
        "       release-channels.ts keep <dir> --version <v> --out <dir> [--base <url>]",
        "       release-channels.ts restore <dir> --version <v> [--base <url>]",
      ].join("\n"),
    );
    process.exit(1);
  }
}
