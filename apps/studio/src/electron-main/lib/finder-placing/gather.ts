import { type Identity, identityOf } from "../file-journal";
import { caseSensitivity, finderEntries } from "../mac-native";
import {
  type Answer,
  type ItemKind,
  type NameRules,
  type PlaceEntry,
  type PlaceRequest,
  sameIdentity,
} from "./plan";
import { copyName, osOf } from "@/shared/os-conventions";
import { randomUUID } from "node:crypto";
import { type Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

/** What `gatherPlaceRequest` reads the file system through, for a test to stand in for. */
export type GatherSeams = {
  /** How the destination's disk compares names; probed when left out. */
  names?: (folder: string) => Promise<NameRules>;
  /** The packages among a folder's entries, by name. */
  packagesIn?: (folder: string) => Promise<ReadonlySet<string>>;
};

/** Each folder from `at` up to the top, nearest first, by identity. */
async function chainOf(at: string): Promise<Identity[]> {
  const chain: Identity[] = [];
  let here = at;
  for (;;) {
    const identity = await identityOf(here);
    if (identity) {
      chain.push(identity);
    }
    const up = path.dirname(here);
    if (up === here) {
      return chain;
    }
    here = up;
  }
}

/** What a thing is, and what its own entry on the disk says of it. */
function describedBy(
  stats: Stats,
  at: string,
  packages: ReadonlySet<string>,
): Pick<PlaceEntry, "kind" | "modifiedAt" | "size"> {
  const kind: ItemKind = stats.isSymbolicLink()
    ? "link"
    : stats.isDirectory()
      ? packages.has(path.basename(at))
        ? "package"
        : "folder"
      : "file";
  return {
    kind,
    modifiedAt: stats.mtimeMs,
    ...(kind === "file" && { size: stats.size }),
  };
}

async function finderPackages(folder: string): Promise<ReadonlySet<string>> {
  const entries = await finderEntries(folder).catch(() => []);
  return new Set(
    entries.flatMap((entry) => (entry.package ? [entry.name] : [])),
  );
}

/** A name with each letter's case flipped; the same name where it has none. */
function flipCase(name: string) {
  return Array.from(name)
    .map((char) =>
      char.toLowerCase() === char ? char.toUpperCase() : char.toLowerCase(),
    )
    .join("");
}

/** What `probeNames` reads, for a test to stand a disk in for. */
export type NameProbe = {
  /** The disk's own answer, where it gives one (the Mac's `pathconf`). */
  caseSensitivity: (folder: string) => Promise<boolean | undefined>;
  identity: (at: string) => Promise<Identity | null>;
  list: (folder: string) => Promise<readonly string[]>;
  platform: NodeJS.Platform;
};

/**
 * Whether the disk under `folder` tells names apart by case. The disk's own
 * answer where it gives one; else read without writing anything: the same
 * path with one letter's case flipped names the same thing on a disk that
 * does not. Only names on the destination's own disk are tried, the folders
 * from it up to where that disk is mounted and then what is in it, since a
 * folder above the mount point is on another disk and answers for that one.
 * Where nothing has a letter, the system's default disk answers. The Mac's
 * disks also treat a composed and a decomposed accent as one name, and the
 * others do not.
 */
export async function probeNames(
  folder: string,
  {
    caseSensitivity: asked = caseSensitivity,
    identity = identityOf,
    list = (at) => fs.readdir(at),
    platform = process.platform,
  }: Partial<NameProbe> = {},
): Promise<NameRules> {
  const unicodeSensitive = platform !== "darwin";
  const said = await asked(folder).catch(() => undefined);
  if (said !== undefined) {
    return { caseSensitive: said, unicodeSensitive };
  }
  const sameThing = async (one: string, other: string) => {
    const [left, right] = await Promise.all([identity(one), identity(other)]);
    return left !== null && right !== null && sameIdentity(left, right);
  };
  const disk = (await identity(folder))?.dev;
  let here = folder;
  for (;;) {
    const up = path.dirname(here);
    // The mount point's own name is looked up on the disk above it.
    if (up === here || (await identity(up))?.dev !== disk) {
      break;
    }
    const base = path.basename(here);
    const flipped = flipCase(base);
    if (flipped !== base) {
      return {
        caseSensitive: !(await sameThing(here, path.join(up, flipped))),
        unicodeSensitive,
      };
    }
    here = up;
  }
  for (const name of await list(folder).catch(() => [])) {
    const flipped = flipCase(name);
    if (flipped !== name) {
      return {
        caseSensitive: !(await sameThing(
          path.join(folder, name),
          path.join(folder, flipped),
        )),
        unicodeSensitive,
      };
    }
  }
  return { caseSensitive: platform === "linux", unicodeSensitive };
}

/**
 * Everything the planner needs about a drop or paste into `folder`, read off
 * the file system now: the destination and what is in it, how its disk
 * compares names, and each source. A source that is not there is left out.
 */
export async function gatherPlaceRequest(
  {
    answers = {},
    folder,
    numbersInPlace,
    op,
    paths,
    replacing,
  }: {
    answers?: Readonly<Record<string, Answer>>;
    folder: string;
    numbersInPlace?: boolean;
    op: "copy" | "move";
    paths: readonly string[];
    replacing?: PlaceRequest["replacing"];
  },
  { names = probeNames, packagesIn = finderPackages }: GatherSeams = {},
): Promise<PlaceRequest> {
  const destination = await fs.realpath(folder);
  const destinationStats = await fs.stat(destination);
  const packages = await packagesIn(destination);
  const entries: PlaceEntry[] = [];
  for (const name of await fs.readdir(destination)) {
    const at = path.join(destination, name);
    const [identity, stats] = await Promise.all([
      identityOf(at),
      fs.lstat(at).catch(() => null),
    ]);
    if (identity && stats) {
      entries.push({ ...describedBy(stats, at, packages), identity, name });
    }
  }
  const sources: PlaceRequest["sources"][number][] = [];
  // Read once for all that are picked in one folder, which can be thousands.
  const parents = new Map<
    string,
    { above: Identity[]; packages: ReadonlySet<string> }
  >();
  for (const at of paths) {
    const parent = path.dirname(at);
    let here = parents.get(parent);
    if (!here) {
      here = {
        above: await chainOf(await fs.realpath(parent).catch(() => parent)),
        packages: await packagesIn(parent),
      };
      parents.set(parent, here);
    }
    const [identity, stats] = await Promise.all([
      identityOf(at),
      fs.lstat(at).catch(() => null),
    ]);
    if (!identity || !stats) {
      continue;
    }
    sources.push({
      ...describedBy(stats, at, here.packages),
      above: here.above,
      identity,
      name: path.basename(at),
      onDestinationDisk: stats.dev === destinationStats.dev,
      path: at,
    });
  }
  const os = osOf(process.platform);
  return {
    answers,
    copyName: (stem, n) => copyName(os, stem, n),
    entries,
    folder: { chain: await chainOf(destination), path: destination },
    join: (one, name) => path.join(one, name),
    names: await names(destination),
    ...(numbersInPlace ? { numbersInPlace } : {}),
    op,
    ...(replacing ? { replacing } : {}),
    sources,
    token: randomUUID().slice(0, 8),
  };
}
