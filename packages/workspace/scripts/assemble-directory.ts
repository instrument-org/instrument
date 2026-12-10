/**
 * Assembles the app directory from its folders into the files the app and
 * the API read, neither of which is committed:
 *
 * - `src/lib/apps/catalog-seed.json`, the directory document the app
 *   imports and the publish workflow serves: every `directory/<slug>/
 *   service.json` in slug order, each Mac app script's file read back into
 *   the lines the entry carries, under a `revision` and `entriesHash`
 *   worked out here.
 * - `directory-icons/`, the icons the app ships, as one folder: each slug's
 *   `icon.png` or `icon.svg` as `<slug>.png` or `<slug>.svg`, its cutout as
 *   `dark/<slug>.png`, and every `look` from the `icon.json` beside it in
 *   `looks.json`.
 *
 * Runs on install (`postinstall`) and wherever the directory is read from a
 * checkout (the vitest configs, the Studio build), and writes a file only
 * when it changed, so it is quick and safe to run often and at once.
 *
 * Plain Node with no dependencies, since install runs it before anything
 * else is ready.
 *
 * Usage:
 *   node packages/workspace/scripts/assemble-directory.ts
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PACKAGE_DIR = path.resolve(import.meta.dirname, "..");

/** One folder per service, named by its slug, plus `leads/`. */
export const DIRECTORY_DIR = path.join(PACKAGE_DIR, "directory");
/** A service's entry, as `AppCatalogEntrySchema` reads it. */
export const SERVICE_FILE = "service.json";
/** Where a service's icon came from, and its look (`ShippedIconLooksSchema`). */
export const ICON_INFO_FILE = "icon.json";
/** A service's icon cut from its white tile, for a dark plate. */
export const CUTOUT_FILE = "cutout.png";
/** The leads ledger, one file per lead; not a service. */
export const LEADS_DIR = "leads";
/** A service's icon file names, the SVG preferred. */
export const ICON_FILES = ["icon.svg", "icon.png"] as const;

export const SEED_FILE = path.join(
  PACKAGE_DIR,
  "src/lib/apps/catalog-seed.json",
);
export const ICONS_OUT_DIR = path.join(PACKAGE_DIR, "directory-icons");
const LOOKS_FILE = "looks.json";
const CUTOUTS_DIR = "dark";

const GENERATED_FROM = "integrations.sh curated catalog";

/**
 * What the directory's entries are made from, for the revision: the
 * services, their scripts, this file, and the seed as it was committed
 * before the folders, so history before them still counts.
 */
const ENTRY_SOURCES = [
  `:(glob)directory/*/${SERVICE_FILE}`,
  ":(glob)directory/*/scripts/**",
  "scripts/assemble-directory.ts",
];
const COMMITTED_SEED = "src/lib/apps/catalog-seed.json";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(file: string): Json {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Json;
}

/** The slugs with a folder, in the order the directory lists them. */
export function directorySlugs(): string[] {
  return fs
    .readdirSync(DIRECTORY_DIR, { withFileTypes: true })
    .filter((item) => item.isDirectory() && item.name !== LEADS_DIR)
    .map((item) => item.name)
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * A Mac app script's `script` as its folder writes it, a file beside the
 * service, read back into the lines the entry carries.
 */
function withScriptLines(surface: Json, folder: string): Json {
  if (!isObject(surface) || !Array.isArray(surface.scripts)) {
    return surface;
  }
  return {
    ...surface,
    scripts: surface.scripts.map((script) => {
      if (!isObject(script) || typeof script.script !== "string") {
        return script;
      }
      const text = fs.readFileSync(path.join(folder, script.script), "utf8");
      return {
        ...script,
        script: text.replace(/\r?\n$/, "").split(/\r?\n/),
      };
    }),
  };
}

/** One service's entry, from its folder. */
function readEntry(slug: string): JsonObject {
  const folder = path.join(DIRECTORY_DIR, slug);
  const entry = readJson(path.join(folder, SERVICE_FILE));
  if (!isObject(entry) || entry.slug !== slug) {
    throw new Error(`${slug}/${SERVICE_FILE}: its slug is not "${slug}"`);
  }
  return {
    ...entry,
    ...(Array.isArray(entry.interfaces) && {
      interfaces: entry.interfaces.map((surface) =>
        withScriptLines(surface, folder),
      ),
    }),
    ...(Array.isArray(entry.ways) && {
      ways: entry.ways.map((way) =>
        isObject(way) && way.reach !== undefined
          ? { ...way, reach: withScriptLines(way.reach, folder) }
          : way,
      ),
    }),
  };
}

/** Every entry, in slug order. */
export function readDirectoryEntries(): JsonObject[] {
  return directorySlugs()
    .filter((slug) =>
      fs.existsSync(path.join(DIRECTORY_DIR, slug, SERVICE_FILE)),
    )
    .map(readEntry);
}

/** As `appCatalogEntriesHash` in `catalog.ts`, which a test holds this to. */
function entriesHash(entries: Json[]): string {
  return createHash("sha256")
    .update(JSON.stringify(entries))
    .digest("hex")
    .slice(0, 16);
}

function git(args: string[]): string {
  return execFileSync("git", args, {
    cwd: PACKAGE_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/**
 * When the directory's entries last changed, as an ISO time; a build refuses
 * a served directory older than its own (`applyServedAppCatalog`), so this
 * only ever moves forward along a branch.
 *
 * The newest commit that touched what the entries are made from, by its
 * committer time, which a rebase onto main moves to when it landed. A shallow
 * clone (CI, release builds) sees its oldest commit as adding every file, so
 * the answer there is that commit or a later one: never older than the real
 * one, at worst a little newer, which refuses only served copies with the
 * entries this build already has. An uncommitted change counts from when its
 * file was last written, so a directory edited by hand is newer than the one
 * served. Without git or a commit that has the directory, now: the one time
 * sure not to be older.
 */
export function directoryRevision(): string {
  let committed: number;
  let root: string;
  try {
    root = git(["rev-parse", "--show-toplevel"]);
    committed =
      Number(
        git([
          "log",
          "-1",
          "--format=%ct",
          "--",
          ...ENTRY_SOURCES,
          COMMITTED_SEED,
        ]),
      ) * 1000;
  } catch {
    return new Date().toISOString();
  }
  // No commit has the directory: a copy of it inside some other repository.
  if (!(committed > 0)) {
    return new Date().toISOString();
  }
  const changed = git([
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    ...ENTRY_SOURCES,
  ])
    .split("\0")
    .filter((line) => line.length > 3)
    .map((line) => path.join(root, line.slice(3)));
  let newest = committed;
  for (const file of changed) {
    // A deleted file shows in the folder it was taken from.
    let at = file;
    while (!fs.existsSync(at) && at !== path.dirname(at)) {
      at = path.dirname(at);
    }
    newest = Math.max(newest, Math.floor(fs.statSync(at).mtimeMs));
  }
  return new Date(newest).toISOString();
}

/** The directory document, as the app imports it and the API serves it. */
export function assembleDirectoryDocument() {
  const entries = readDirectoryEntries();
  return {
    generatedFrom: GENERATED_FROM,
    revision: directoryRevision(),
    entriesHash: entriesHash(entries),
    entries,
  };
}

/** Writes a file through a rename, and only when its bytes change. */
function writeIfChanged(file: string, bytes: Buffer | string): boolean {
  const next = typeof bytes === "string" ? Buffer.from(bytes) : bytes;
  const current = fs.existsSync(file) ? fs.readFileSync(file) : undefined;
  if (current?.equals(next)) {
    return false;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, next);
  fs.renameSync(temporary, file);
  return true;
}

/** Writes the directory document; whether it changed. */
export function writeDirectorySeed(file = SEED_FILE): boolean {
  return writeIfChanged(
    file,
    `${JSON.stringify(assembleDirectoryDocument(), null, 2)}\n`,
  );
}

/** A copy that keeps its source's time, so a later run can skip it by size and time. */
function copyIfChanged(from: string, to: string): void {
  const source = fs.statSync(from);
  const target = fs.statSync(to, { throwIfNoEntry: false });
  if (
    target?.size === source.size &&
    Math.floor(target.mtimeMs) === Math.floor(source.mtimeMs)
  ) {
    return;
  }
  const temporary = `${to}.${process.pid}.tmp`;
  fs.copyFileSync(from, temporary);
  fs.utimesSync(temporary, source.atime, source.mtime);
  fs.renameSync(temporary, to);
}

/** Writes the folder of icons the app ships (`directory-icons/`). */
export function writeDirectoryIcons(outDir = ICONS_OUT_DIR): void {
  const cutoutsDir = path.join(outDir, CUTOUTS_DIR);
  fs.mkdirSync(cutoutsDir, { recursive: true });
  const looks: JsonObject = {};
  const icons = new Set<string>();
  const cutouts = new Set<string>();
  for (const slug of directorySlugs()) {
    const folder = path.join(DIRECTORY_DIR, slug);
    const icon = ICON_FILES.find((name) =>
      fs.existsSync(path.join(folder, name)),
    );
    if (icon === undefined) {
      continue;
    }
    const shipped = `${slug}${path.extname(icon)}`;
    copyIfChanged(path.join(folder, icon), path.join(outDir, shipped));
    icons.add(shipped);
    const info = path.join(folder, ICON_INFO_FILE);
    const look = fs.existsSync(info) ? readJson(info) : undefined;
    if (isObject(look) && look.look !== undefined) {
      looks[shipped] = look.look;
    }
    if (fs.existsSync(path.join(folder, CUTOUT_FILE))) {
      copyIfChanged(
        path.join(folder, CUTOUT_FILE),
        path.join(cutoutsDir, `${slug}.png`),
      );
      cutouts.add(`${slug}.png`);
    }
  }
  for (const file of fs.readdirSync(outDir)) {
    if (/\.(?:png|svg)$/.test(file) && !icons.has(file)) {
      fs.rmSync(path.join(outDir, file));
    }
  }
  for (const file of fs.readdirSync(cutoutsDir)) {
    if (!cutouts.has(file)) {
      fs.rmSync(path.join(cutoutsDir, file));
    }
  }
  writeIfChanged(
    path.join(outDir, LOOKS_FILE),
    `${JSON.stringify(looks, null, 2)}\n`,
  );
}

if (import.meta.main) {
  const out = process.argv.indexOf("--seed");
  const seed =
    out === -1 ? SEED_FILE : path.resolve(process.argv[out + 1] ?? "");
  const changed = writeDirectorySeed(seed);
  writeDirectoryIcons();
  console.log(
    `[assemble-directory] ${changed ? "wrote" : "unchanged"} ${path.relative(process.cwd(), seed)}`,
  );
}
